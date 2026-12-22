import { ipcMain, IpcMainEvent } from "electron";
import log from "electron-log";
import enableScript from "./script/enable.script?raw";
import disableScript from "./script/disable.script?raw";
import Integration from "../integration";
import AppWindowManager from "../../services/windowmanager";
import YTMViewManager from "../../services/ytmviewmanager";
import { startDownloadFlow } from "./download-window";

export default class Downloader extends Integration {
    public override name = "Downloader";
    public override storeEnableProperty: Integration["storeEnableProperty"] = "integrations.downloaderEnabled";

    private injected = false;
    private ipcRegistered = false;

//    private ytmViewRecreatedListener = () => {
//        this.injected = false;
//        void this.onEnabled();
//    };

    // A reload or a recreated view drops the injected script, so inject it again
    private pageReadyListener = () => {
        if (!this.isEnabled) return;
        this.executeYTMScript(enableScript);
        this.injected = true;
    };

    private handleDownloadRequest = (event: IpcMainEvent, videoId: unknown) => {
        if (!this.isEnabled) return;

        const ytmViewManager = this.getService(YTMViewManager);
        if (event.sender !== ytmViewManager.getView()?.webContents) return;
        if (typeof videoId !== "string" || !/^[\w-]{11}$/.test(videoId)) return;

        const windowManager = this.getService(AppWindowManager);
        const parent = windowManager.hasWindow("Main") ? windowManager.getWindow("Main")._getElectronWindow() : undefined;
        void startDownloadFlow(parent, videoId);
    };

    public override onSetup(): void {
        if (!this.ipcRegistered) {
            ipcMain.on("downloader:request", this.handleDownloadRequest);
            this.ipcRegistered = true;
        }
    }

    public override async onEnabled(): Promise<void> {
        const ytmViewManager = this.getService(YTMViewManager);

//      ytmViewManager.on("view-recreated", this.ytmViewRecreatedListener);
        ipcMain.off("ytmView:ready", this.pageReadyListener); // avoid duplicate listeners
        ipcMain.on("ytmView:ready", this.pageReadyListener);

        if (!this.injected) {
            await ytmViewManager.ready();
            if (!this.isEnabled || this.injected) return;
            this.executeYTMScript(enableScript);
            this.injected = true;
            log.info("[Downloader] Enabled");
        }
    }

    public override async onDisabled(): Promise<void> {
        const ytmViewManager = this.getService(YTMViewManager);

//      ytmViewManager.off("view-recreated", this.ytmViewRecreatedListener);
        ipcMain.off("ytmView:ready", this.pageReadyListener);

        if (this.injected) {
            await ytmViewManager.ready();
            this.executeYTMScript(disableScript);
            this.injected = false;
            log.info("[Downloader] Disabled");
        }
    }
}
