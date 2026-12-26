import log from "electron-log";
import enableScript from "./script/enable.script?raw";
import disableScript from "./script/disable.script?raw";
import Integration from "../integration";
import YTMViewManager from "../../services/ytmviewmanager";
import { ipcMain } from "electron";

export default class NonStop extends Integration {
    public override name = "NonStop";
    public override storeEnableProperty: Integration["storeEnableProperty"] = "integrations.nonStopEnabled";

    private injected = false;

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

    public override onSetup(): void {}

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
            log.info("[NonStop] Enabled");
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
            log.info("[NonStop] Disabled");
        }
    }
}
