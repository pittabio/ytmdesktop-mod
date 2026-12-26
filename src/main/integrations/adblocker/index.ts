import fs from "node:fs/promises";
import path from "node:path";
import { app, ipcMain, session } from "electron";
import log from "electron-log";
import { ElectronBlocker, fullLists } from "@ghostery/adblocker-electron";
import ConfigStore from "../../services/configstore";
import YTMViewManager from "../../services/ytmviewmanager";
import Integration from "../integration";

export default class AdBlocker extends Integration {
    public override name = "AdBlocker";
    public override storeEnableProperty: Integration["storeEnableProperty"] = "integrations.adBlockerEnabled";

    private blocker: ElectronBlocker | null = null;
    private blockerPromise: Promise<ElectronBlocker> | null = null;
    private active = false;

    private getYTMSession() {
        return session.fromPartition(app.isPackaged ? "persist:ytmview" : "persist:ytmview-dev");
    }

    private getBlocker(): Promise<ElectronBlocker> {
        if (this.blocker) return Promise.resolve(this.blocker);
        if (!this.blockerPromise) {
            const cachePath = path.join(app.getPath("userData"), "adblocker-engine.bin");
            this.blockerPromise = ElectronBlocker.fromLists(
                fetch,
                fullLists,
                { enableCompression: true },
                {
                    path: cachePath,
                    read: filePath => fs.readFile(filePath),
                    write: (filePath, contents) => fs.writeFile(filePath, contents)
                }
            ).then(blocker => {
                // Scriptlets declare global helpers that overwrite each other, so give each one its own scope
                const getCosmeticsFilters = blocker.getCosmeticsFilters.bind(blocker);
                blocker.getCosmeticsFilters = options => {
                    const result = getCosmeticsFilters(options);
                    return { ...result, scripts: result.scripts.map(script => `(() => {\n${script}\n})();`) };
                };

                this.blocker = blocker;
                return blocker;
            }).catch(err => {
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

//      await this.prepareSession();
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
