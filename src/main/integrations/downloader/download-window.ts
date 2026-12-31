import { ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { app, BaseWindow, BrowserWindow, dialog, shell } from "electron";
import log from "electron-log";
import ConfigStore from "../../services/configstore";
import { BinaryProgressCtx, ensureDeno, ensureFfmpeg, ensureYtDlp } from "./binaries";
import { DOWNLOAD_PAGE_HTML } from "./download-page";
import { cleanupPartials, fetchInfo, killTree, runDownload, VideoInfo, waitForExit } from "./ytdlp";

export const getDefaultDownloadDir = () => path.join(app.getPath("downloads"), "YTM Downloads");

export const getDownloadDir = (configStore?: ConfigStore): string => {
    const custom = configStore?.get("integrations")?.downloaderOutputDir;
    return typeof custom === "string" && custom.trim().length > 0 ? path.normalize(custom.trim()) : getDefaultDownloadDir();
};

const MP3_QUALITIES = ["0", "320K", "192K", "128K"];

type Choice = { kind: "mp4"; height: number } | { kind: "mp3"; audioQuality: string };
type QueueItem = { videoId: string; title?: string };
type Phase = "loading" | "options" | "downloading" | "result";
type PendingAction = { type: "choice"; choice: Choice } | { type: "replace" } | { type: "close" };

let activeWin: BrowserWindow | null = null;
let activeTrigger: ((videoId: string, title?: string) => void) | null = null;
let closingPromise: Promise<void> | null = null;
let quitting = false;

app.on("before-quit", () => {
    quitting = true;
});

async function findDownloadedFile(dir: string, videoId: string): Promise<string | null> {
    try {
        const marker = `[${videoId}]`;
        const names = (await fs.readdir(dir)).filter(
            n => n.includes(marker) && !/\.(part(-Frag\d+)?|ytdl)$/.test(n) && !/\]\.(f[\w-]+|temp)\.[A-Za-z0-9]+$/.test(n)
        );
        const withTime = await Promise.all(names.map(async n => ({ n, t: (await fs.stat(path.join(dir, n))).mtimeMs })));
        withTime.sort((a, b) => b.t - a.t);
        return withTime[0] ? path.join(dir, withTime[0].n) : null;
    } catch {
        return null;
    }
}

export async function startDownloadFlow(parent: BaseWindow | undefined, videoId: string, configStore: ConfigStore, initialTitle?: string): Promise<void> {
    if (!/^[\w-]{11}$/.test(videoId)) return;

    if (activeTrigger && activeWin && !activeWin.isDestroyed()) {
        if (activeWin.isMinimized()) activeWin.restore();
        activeWin.show();
        activeWin.focus();
        activeTrigger(videoId, initialTitle);
        return;
    }

    if (closingPromise) {
        await closingPromise;
        if (activeTrigger && activeWin && !activeWin.isDestroyed()) {
            if (activeWin.isMinimized()) activeWin.restore();
            activeWin.show();
            activeWin.focus();
            activeTrigger(videoId, initialTitle);
            return;
        }
    }

    let currentVideoId = videoId;
    let currentTitle = initialTitle;
    let nextVideoId: string | null = null;
    let nextTitle: string | undefined = undefined;
    let replacing = false;
    let phase: Phase = "loading";
    let busy = true;
    let cancelled = false;
    let downloading = false;
    let completed = false;
    let current: ChildProcess | null = null;
    let info: VideoInfo | null = null;
    let lastChosen: Choice | null = null;
    let activeOutDir = getDownloadDir(configStore);
    let lastFinalPath: string | null = null;
    let lastResultVideoId = videoId;
    let pendingAction: ((a: PendingAction) => void) | null = null;
    let cleanup: Promise<void> | null = null;
    const queue: QueueItem[] = [];
    const ac = new AbortController();

    const win = new BrowserWindow({
        width: 460,
        height: 495,
        parent,
        modal: false,
        resizable: false,
        minimizable: true,
        maximizable: false,
        frame: false,
        show: false,
        backgroundColor: "#121212",
        titleBarStyle: "hidden",
        titleBarOverlay: { color: "#121212", symbolColor: "#BBBBBB", height: 36 },
        webPreferences: { sandbox: true, contextIsolation: true, devTools: false }
    });
    activeWin = win;

    const alive = () => !cancelled && !win.isDestroyed();

    const send = async (state: object) => {
        if (win.isDestroyed()) return;
        try {
            await win.webContents.executeJavaScript(`window.setState(${JSON.stringify(state)})`);
        } catch {
            /* window closing */
        }
    };

    const sendOutDir = async () => {
        if (win.isDestroyed()) return;
        const dir = getDownloadDir(configStore);
        const isCustom = dir !== getDefaultDownloadDir();
        try {
            await win.webContents.executeJavaScript(`window.setOutDir(${JSON.stringify(dir)}, ${JSON.stringify(isCustom)})`);
        } catch {
            /* window closing */
        }
    };

    const sendQueue = async () => {
        if (win.isDestroyed()) return;
        try {
            await win.webContents.executeJavaScript(`window.setQueue(${JSON.stringify(queue)})`);
        } catch {
            /* window closing */
        }
    };

    let lastSend = 0;
    const sendThrottled = (state: object) => {
        const now = Date.now();
        if (now - lastSend < 100) return;
        lastSend = now;
        void send(state);
    };

    const killAndClean = (): Promise<void> => {
        cleanup ??= (async () => {
            const child = current;
            killTree(child);
            await waitForExit(child);
            if (downloading && !completed) await cleanupPartials(activeOutDir, currentVideoId);
        })();
            return cleanup;
    };

    const cancel = () => {
        if (cancelled) return;
        cancelled = true;
        queue.length = 0;
        ac.abort();
        void killAndClean();
        pendingAction?.({ type: "close" });
        pendingAction = null;
        busy = false;
        if (!win.isDestroyed()) win.close();
    };

    const openDownloadLocation = async () => {
        let target = lastFinalPath ? path.normalize(lastFinalPath) : null;
        const exists = target
        ? await fs.access(target).then(
            () => true,
                                        () => false
        )
        : false;
        if (!exists) target = await findDownloadedFile(activeOutDir, lastResultVideoId);
        if (target) {
            shell.showItemInFolder(target);
            return;
        }
        await fs.mkdir(activeOutDir, { recursive: true }).catch(() => undefined);
        const error = await shell.openPath(activeOutDir);
        if (error) log.warn("[Downloader] shell.openPath failed:", error);
    };

    activeTrigger = (newId: string, newTitle?: string) => {
        if (cancelled || win.isDestroyed()) return;
        if (phase === "downloading" || queue.length > 0) {
            if (newId === currentVideoId || queue.some(q => q.videoId === newId)) return;
            queue.push({ videoId: newId, title: newTitle });
            void sendQueue();
            return;
        }
        if ((phase === "loading" || phase === "options") && newId === currentVideoId && !replacing) return;
        nextVideoId = newId;
        nextTitle = newTitle;
        replacing = true;
        if (phase === "loading") {
            killTree(current);
        } else if (pendingAction) {
            const resolve = pendingAction;
            pendingAction = null;
            resolve({ type: "replace" });
        }
    };

    const onMessage = (raw: unknown) => {
        const m = raw as { type?: string; kind?: string; quality?: string; videoId?: string };
        switch (m?.type) {
            case "cancel":
                cancel();
                break;
            case "close":
                busy = false;
                pendingAction?.({ type: "close" });
                pendingAction = null;
                win.close();
                break;
            case "open-folder":
                void openDownloadLocation();
                break;
            case "choose-dir":
                if (phase !== "options" || win.isDestroyed()) return;
                void dialog
                .showOpenDialog(win, {
                    title: "Choose download folder",
                    defaultPath: getDownloadDir(configStore),
                        properties: ["openDirectory", "createDirectory"]
                })
                .then(res => {
                    if (!alive() || res.canceled || !res.filePaths[0]) return;
                    const picked = path.normalize(res.filePaths[0]);
                    configStore.set("integrations.downloaderOutputDir", picked === getDefaultDownloadDir() ? null : picked);
                    void sendOutDir();
                });
                break;
            case "reset-dir":
                if (phase !== "options" || win.isDestroyed()) return;
                configStore.set("integrations.downloaderOutputDir", null);
            void sendOutDir();
            break;
            case "queue-remove":
                if (typeof m.videoId === "string") {
                    const idx = queue.findIndex(q => q.videoId === m.videoId);
                    if (idx >= 0) {
                        queue.splice(idx, 1);
                        void sendQueue();
                    }
                }
                break;
            case "start": {
                if (!pendingAction || !info) return;
                let choice: Choice | null = null;
                if (m.kind === "mp4") {
                    const height = Number(m.quality);
                    if (info.heights.includes(height)) choice = { kind: "mp4", height };
                } else if (m.kind === "mp3" && typeof m.quality === "string" && MP3_QUALITIES.includes(m.quality)) {
                    choice = { kind: "mp3", audioQuality: m.quality };
                }
                if (choice) {
                    const resolve = pendingAction;
                    pendingAction = null;
                    resolve({ type: "choice", choice });
                }
                break;
            }
        }
    };

    win.webContents.setWindowOpenHandler(({ url: openUrl }) => {
        if (openUrl.startsWith("ytmd-dl:")) {
            try {
                onMessage(JSON.parse(decodeURIComponent(openUrl.slice("ytmd-dl:".length))));
            } catch (err) {
                log.warn("[Downloader] Bad message from download window", err);
            }
        }
        return { action: "deny" };
    });

    win.webContents.on("will-navigate", e => e.preventDefault());

    win.on("close", e => {
        if (busy && !quitting) {
            e.preventDefault();
            setImmediate(cancel);
        }
    });

    win.on("closed", () => {
        activeWin = null;
        activeTrigger = null;
        ac.abort();
        pendingAction?.({ type: "close" });
        pendingAction = null;
        closingPromise = killAndClean().finally(() => {
            closingPromise = null;
        });
    });

    try {
        await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(DOWNLOAD_PAGE_HTML));
    } catch (err) {
        log.error("[Downloader] Failed to load download window", err);
        busy = false;
        activeTrigger = null;
        activeWin = null;
        win.destroy();
        return;
    }

    win.show();

    const ctx: BinaryProgressCtx = {
        signal: ac.signal,
        onStatus: (text, percent) => sendThrottled({ view: "loading", text, percent })
    };

    try {
        await send({ view: "loading", text: "Preparing yt-dlp…", percent: null });
        const bin = await ensureYtDlp(ctx);
        if (!alive()) return;

        await send({ view: "loading", text: "Preparing JavaScript runtime…", percent: null });
        const deno = await ensureDeno(ctx).catch((err): string | null => {
            log.warn("[Downloader] Deno unavailable, continuing without it:", err);
            return null;
        });
        if (!alive()) return;

        let ffmpegDir: string | null = null;
        let autoStart = false;
        let batchTotal = 0;
        let successCount = 0;
        let failedCount = 0;
        let lastError = "";

        while (alive()) {
            if (replacing && nextVideoId) {
                currentVideoId = nextVideoId;
                currentTitle = nextTitle;
                nextVideoId = null;
                nextTitle = undefined;
                replacing = false;
                autoStart = false;
                batchTotal = 0;
                successCount = 0;
                failedCount = 0;
                lastError = "";
            }

            busy = true;
            downloading = false;
            completed = false;
            info = null;
            const url = `https://www.youtube.com/watch?v=${currentVideoId}`;

            if (autoStart) {
                phase = "downloading";
                await send({ view: "progress", title: currentTitle || currentVideoId, stage: "processing", percent: null, speed: "", eta: "", queue });
            } else {
                phase = "loading";
                await send({ view: "loading", text: "Fetching media info…", percent: null });
            }

            try {
                info = await fetchInfo(bin, url, deno, c => (current = c));
                currentTitle = info.title;
            } catch (err) {
                if (!alive()) return;
                if (replacing) continue;
                if (autoStart) {
                    failedCount++;
                    lastError = err instanceof Error ? err.message : String(err);
                    const next = queue.shift();
                    if (next) {
                        currentVideoId = next.videoId;
                        currentTitle = next.title;
                        continue;
                    }
                    autoStart = false;
                    // Fall through to result summary below
                } else {
                    throw err;
                }
            }

            if (!alive()) return;
            if (replacing) continue;

            let choice: Choice | null = null;
            if (info) {
                if (autoStart && lastChosen) {
                    if (lastChosen.kind === "mp3") {
                        choice = lastChosen;
                    } else if (info.heights.length > 0) {
                        const targetH = lastChosen.height;
                        const picked = info.heights.find(h => h <= targetH) ?? info.heights[0];
                        choice = { kind: "mp4", height: picked };
                    } else {
                        choice = { kind: "mp3", audioQuality: "0" };
                    }
                } else {
                    phase = "options";
                    activeOutDir = getDownloadDir(configStore);
                    await send({
                        view: "options",
                        title: info.title,
                        heights: info.heights,
                        outDir: activeOutDir,
                        isCustomDir: activeOutDir !== getDefaultDownloadDir()
                    });
                    const act = await new Promise<PendingAction>(resolve => (pendingAction = resolve));
                    if (!alive() || act.type === "close") return;
                    if (act.type === "replace") continue;
                    choice = act.choice;
                    lastChosen = choice;
                    batchTotal = 1;
                    successCount = 0;
                    failedCount = 0;
                    lastError = "";
                }
            }

            if (choice && info) {
                phase = "downloading";
                if (!ffmpegDir) {
                    if (!autoStart) await send({ view: "loading", text: "Preparing ffmpeg…", percent: null });
                    ffmpegDir = await ensureFfmpeg(ctx);
                    if (!alive()) return;
                }

                activeOutDir = getDownloadDir(configStore);
                await fs.mkdir(activeOutDir, { recursive: true });
                await send({
                    view: "progress",
                    title: info.title,
                    stage: choice.kind === "mp4" ? "video" : "audio",
                    percent: null,
                    speed: "",
                    eta: "",
                    queue
                });

                downloading = true;
                try {
                    const outPath = await runDownload(
                        {
                            bin,
                            denoPath: deno,
                            ffmpegDir,
                            url,
                            outDir: activeOutDir,
                            kind: choice.kind,
                            height: choice.kind === "mp4" ? choice.height : undefined,
                            audioQuality: choice.kind === "mp3" ? choice.audioQuality : undefined
                        },
                        c => (current = c),
                                                        p => sendThrottled({ view: "progress", ...p })
                    );
                    if (!alive()) return;
                    completed = true;
                    successCount++;
                    lastFinalPath = outPath;
                    lastResultVideoId = currentVideoId;
                } catch (err) {
                    if (!alive()) return;
                    failedCount++;
                    lastError = err instanceof Error ? err.message : String(err);
                    log.error("[Downloader] Download failed for", currentVideoId, err);
                    await cleanupPartials(activeOutDir, currentVideoId);
                } finally {
                    downloading = false;
                }
            }

            const next = queue.shift();
            if (next) {
                batchTotal++;
                autoStart = true;
                currentVideoId = next.videoId;
                currentTitle = next.title;
                continue;
            }

            phase = "result";
            busy = false;
            autoStart = false;

            const total = Math.max(batchTotal, successCount + failedCount);
            if (total <= 1) {
                if (successCount > 0) {
                    await send({ view: "result", ok: true, text: "Download complete", canOpen: true });
                } else {
                    await send({ view: "result", ok: false, text: lastError || "Download failed", canOpen: false });
                }
            } else {
                const ok = successCount > 0;
                const text = failedCount === 0 ? `All ${successCount} downloads complete` : `Completed ${successCount}/${total} (${failedCount} failed)`;
                await send({ view: "result", ok, text, canOpen: ok });
            }

            const after = await new Promise<PendingAction>(resolve => (pendingAction = resolve));
            if (!alive() || after.type === "close") return;
            // after.type === "replace": loop restarts with nextVideoId
        }
    } catch (err) {
        if (cancelled) return;
        log.error("[Downloader] Download failed", err);
        busy = false;
        phase = "result";
        await send({
            view: "result",
            ok: false,
            text: err instanceof Error ? err.message : String(err),
                    canOpen: false
        });
    }
}
