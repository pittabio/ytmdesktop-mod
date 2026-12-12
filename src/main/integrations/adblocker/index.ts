import fs from "node:fs/promises";
import path from "node:path";
import { app, session } from "electron";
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
                this.blocker = blocker;
                return blocker;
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
        // If active, it begins reading/downloading the lists immediately, even before app.ready
        if (this.getService(ConfigStore).get("integrations.adBlockerEnabled")) {
            void this.getBlocker().catch(err => {
                log.error("[AdBlocker] Failed to preload blocker", err);
            });
        }
    }

    public override async onEnabled(): Promise<void> {
        if (this.active) return;

        await this.prepareSession();

        // If the user disabled the option while they were still downloading the lists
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
