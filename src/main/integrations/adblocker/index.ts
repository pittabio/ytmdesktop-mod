import fs from "node:fs/promises";
import path from "node:path";
import { app, ipcMain, session } from "electron";
import log from "electron-log";
import { ElectronBlocker, fullLists } from "@ghostery/adblocker-electron";
import ConfigStore from "../../services/configstore";
import YTMViewManager from "../../services/ytmviewmanager";
import Integration from "../integration";

const LISTS_UPDATE_INTERVAL_MS = 3 * 24 * 60 * 60 * 1000; // 3 giorni

export default class AdBlocker extends Integration {
    public override name = "AdBlocker";
    public override storeEnableProperty: Integration["storeEnableProperty"] = "integrations.adBlockerEnabled";

    private blocker: ElectronBlocker | null = null;
    private blockerPromise: Promise<ElectronBlocker> | null = null;
    private active = false;
    private refreshInFlight = false;

    private getYTMSession() {
        return session.fromPartition(app.isPackaged ? "persist:ytmview" : "persist:ytmview-dev");
    }

    private getCachePath() {
        return path.join(app.getPath("userData"), "adblocker-engine.bin");
    }

    private async atomicWrite(filePath: string, contents: Uint8Array): Promise<void> {
        const tmpPath = `${filePath}.tmp`;
        try {
            await fs.writeFile(tmpPath, contents);
            await fs.rename(tmpPath, filePath);
        } catch (err) {
            await fs.rm(tmpPath, { force: true }).catch(() => undefined);
            throw err;
        }
    }

    private isolateScriptlets(blocker: ElectronBlocker): ElectronBlocker {
        // Scriptlets declare global helpers that overwrite each other, so give each one its own scope
        const getCosmeticsFilters = blocker.getCosmeticsFilters.bind(blocker);
        blocker.getCosmeticsFilters = options => {
            const result = getCosmeticsFilters(options);
            return { ...result, scripts: result.scripts.map(script => `(() => {\n${script}\n})();`) };
        };
        return blocker;
    }

    private async maybeRefreshListsInBackground(): Promise<void> {
        if (this.refreshInFlight) return;
        const cachePath = this.getCachePath();
        let mtimeMs = 0;
        try {
            mtimeMs = (await fs.stat(cachePath)).mtimeMs;
        } catch {
            return; // nessuna cache presente: verrà creata dal caricamento principale
        }

        if (Date.now() - mtimeMs < LISTS_UPDATE_INTERVAL_MS) return;

        this.refreshInFlight = true;
        log.info("[AdBlocker] Filter lists cache is older than 3 days, refreshing in background…");
        try {
            // Scarica in memoria senza sovrascrivere la cache esistente in caso di errore
            const fresh = await ElectronBlocker.fromLists(fetch, fullLists, { enableCompression: true });
            await this.atomicWrite(cachePath, fresh.serialize());
            this.isolateScriptlets(fresh);

            if (this.active && this.blocker) {
                const ytmSession = this.getYTMSession();
                this.blocker.disableBlockingInSession(ytmSession);
                this.blocker = fresh;
                this.blocker.enableBlockingInSession(ytmSession);
            } else {
                this.blocker = fresh;
            }
            this.blockerPromise = Promise.resolve(fresh);
            log.info("[AdBlocker] Filter lists refreshed and cached");
        } catch (err) {
            log.warn("[AdBlocker] Failed to refresh filter lists, keeping cached engine:", err);
        } finally {
            this.refreshInFlight = false;
        }
    }

    private getBlocker(): Promise<ElectronBlocker> {
        if (this.blocker) return Promise.resolve(this.blocker);
        if (!this.blockerPromise) {
            const cachePath = this.getCachePath();
            this.blockerPromise = ElectronBlocker.fromLists(
                fetch,
                fullLists,
                { enableCompression: true },
                {
                    path: cachePath,
                    read: filePath => fs.readFile(filePath),
                                                            write: (filePath, contents) => this.atomicWrite(filePath, contents)
                }
            )
            .then(blocker => {
                this.blocker = this.isolateScriptlets(blocker);
                void this.maybeRefreshListsInBackground();
                return this.blocker;
            })
            .catch(err => {
                this.blockerPromise = null; // allow a retry
                throw err;
            });
        }
        return this.blockerPromise;
    }

    public async prepareSession(): Promise<void> {
        if (this.active) return;
        const blocker = await this.getBlocker();
        if (this.active) return;
        blocker.enableBlockingInSession(this.getYTMSession());
        this.active = true;
        log.info("[AdBlocker] Blocking enabled on YTM session");
    }

    public override onSetup(): void {
        // The preload asks on every page load, so runtime toggles apply after a reload
        ipcMain.on("adblocker:isEnabled", event => {
            event.returnValue = this.getService(ConfigStore).get("integrations.adBlockerEnabled");
        });
        // If enabled, start loading the lists right away, even before app.ready
        if (this.getService(ConfigStore).get("integrations.adBlockerEnabled")) {
            void this.getBlocker().catch(err => {
                log.error("[AdBlocker] Failed to preload blocker", err);
            });
        }
    }

    public override async onEnabled(): Promise<void> {
        if (this.active) return;
        try {
            await this.prepareSession();
        } catch (err) {
            log.error("[AdBlocker] Failed to enable", err);
            return;
        }
        // The option may have been disabled while the lists were downloading
        if (!this.isEnabled) {
            this.onDisabled();
            return;
        }
        // If YTMView is already loaded (e.g., the switch was toggled at runtime via Settings), reload to clear the page.
        const webContents = this.getService(YTMViewManager).getView()?.webContents;
        if (webContents && webContents.getURL()) {
            webContents.reloadIgnoringCache();
        }
    }

    public override onDisabled(): void {
        if (!this.blocker || !this.active) return;
        this.blocker.disableBlockingInSession(this.getYTMSession());
        this.active = false;
        log.info("[AdBlocker] Blocking disabled on YTM session");
        const webContents = this.getService(YTMViewManager).getView()?.webContents;
        if (webContents && webContents.getURL()) {
            webContents.reloadIgnoringCache();
        }
    }
}
