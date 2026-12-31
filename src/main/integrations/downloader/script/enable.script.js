(function () {
    if (window.__YTMD_DOWNLOADER__) return;

    const ORIGIN = "https://music.youtube.com/";
    const ID_RE = /^[\w-]{11}$/;
    const ITEM_TAG = "ytmusic-menu-service-item-download-renderer";

    const BTN_ID = "ytmd-quick-download-btn";
    const STYLE_ID = "ytmd-quick-download-style";
    const SVG_NS = "http://www.w3.org/2000/svg";

    let lastMenuTitle = null;

    function getCurrentTitle() {
        const api = window.__YTMD_HOOK__?.ytmPlayerController?.playerApi;
        const t =
            api?.getVideoData?.()?.title ||
            api?.getPlayerResponse?.()?.videoDetails?.title ||
            document.querySelector("ytmusic-player-bar .title")?.textContent;
            return typeof t === "string" && t.trim() ? t.trim() : null;
        }

        const ROW_SELECTOR = "ytmusic-player-queue-item, ytmusic-responsive-list-item-renderer, ytmusic-two-row-item-renderer, ytmusic-playlist-panel-video-renderer, ytmusic-grid-video-renderer, ytmusic-player-bar";

        function titleFromMenuRow(target) {
            if (!(target instanceof Element)) return null;
            const row = target.closest(ROW_SELECTOR);
            if (!row) return null;

            const dataTitle =
            row.data?.title?.runs?.[0]?.text ||
            row.data?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text;
            if (typeof dataTitle === "string" && dataTitle.trim()) return dataTitle.trim();

            for (const el of row.querySelectorAll("#video-title, .song-title, .title-column .title, .title-group .title, yt-formatted-string.title, .title, a[href*='watch?v=']")) {
                const t = el.textContent?.trim();
                if (t) return t;
            }
            return null;
        }

        function onPointerDown(e) {
            const row = e.composedPath().find(n => n instanceof Element && n.matches?.(ROW_SELECTOR));
            if (row) {
                lastMenuTitle = titleFromMenuRow(row);
            }
        }

    function getCurrentVideoId() {
        const api = window.__YTMD_HOOK__?.ytmPlayerController?.playerApi;
        const candidates = [
            api?.getVideoData?.()?.video_id,
            api?.getPlayerResponse?.()?.videoDetails?.videoId,
            new URLSearchParams(window.location.search).get("v")
        ];
        for (const id of candidates) {
            if (typeof id === "string" && ID_RE.test(id)) return id;
        }

        const link = document.querySelector('ytmusic-player-bar a[href*="watch?v="]');
        if (link) {
            try {
                const v = new URL(link.getAttribute("href"), ORIGIN).searchParams.get("v");
                if (v && ID_RE.test(v)) return v;
            } catch {}
        }

        return null;
    }

    function ensureStyle() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = `
        #${BTN_ID} {
            width: 40px;
            height: 40px;
            border: none;
            border-radius: 50%;
            background: transparent;
            color: var(--yt-spec-text-secondary, #aaa);
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            padding: 8px;
            margin: 0 2px;
            flex-shrink: 0;
            transition: background-color 0.15s ease, color 0.15s ease;
        }

        #${BTN_ID}:hover {
            background: rgba(255, 255, 255, 0.1);
            color: var(--yt-spec-text-primary, #fff);
        }

        #${BTN_ID} svg {
            width: 22px;
            height: 22px;
            pointer-events: none;
        }`;

        (document.head || document.documentElement).appendChild(style);
    }

    function mountPlayerButton() {
        if (document.getElementById(BTN_ID)) return;
        const playerBar = document.querySelector("ytmusic-player-bar");
        if (!playerBar) return;
        const container =
        playerBar.querySelector(".middle-controls-buttons") ||
        playerBar.querySelector(".right-controls-buttons");
        if (!container) return;

        ensureStyle();

        const btn = document.createElement("button");
        btn.id = BTN_ID;
        btn.type = "button";
        btn.title = "Download track";
        btn.setAttribute("aria-label", "Download track");

        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "currentColor");
        const path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("d", "M5 20h14v-2H5v2zm7-4 6-6h-4V4h-4v6H6l6 6z");
        svg.appendChild(path);
        btn.appendChild(svg);

        btn.addEventListener("click", e => {
            e.preventDefault();
            e.stopPropagation();
            const videoId = getCurrentVideoId();
            if (videoId) {
                window.postMessage({ op: "ytmd-download-request", videoId, title: getCurrentTitle() }, "/");
            }
        });

        const menu = container.querySelector("ytmusic-menu-renderer");
        if (menu) container.insertBefore(btn, menu);
        else container.appendChild(btn);
    }

    function videoIdFromData(item) {
        try {
            const json = JSON.stringify(item.data ?? null) ?? "";
            return json.match(/"videoId":"([\w-]{11})"/)?.[1] ?? null;
        } catch {
            return null;
        }
    }

    function videoIdFromPopupLinks(item) {
        const popup = item.closest("ytmusic-menu-popup-renderer");
        for (const a of popup?.querySelectorAll('a[href*="watch?v="]') ?? []) {
            const v = new URL(a.getAttribute("href"), ORIGIN).searchParams.get("v");
            if (v && ID_RE.test(v)) return v;
        }
        return null;
    }

    function closeMenu(item) {
        item.closest("ytmusic-menu-popup-renderer")?.querySelector("#hidden-close-button")?.click();
        document.querySelectorAll("ytmusic-popup-container tp-yt-iron-dropdown").forEach(d => {
            if (d.opened) d.close();
        });
    }

    function onClick(e) {
        const path = e.composedPath();
        const menuBtn = path.find(n => n instanceof Element && n.localName === "ytmusic-menu-renderer");
        if (menuBtn) {
            lastMenuTitle = titleFromMenuRow(menuBtn);
        }

        const item = path.find(n => n.localName === ITEM_TAG);
        if (!item) return;

        const videoId = videoIdFromData(item) ?? videoIdFromPopupLinks(item);
        // Without a video id (albums, playlists) let YouTube Music handle the click
        if (!videoId) return;

        e.preventDefault();
        e.stopImmediatePropagation();
        const title = lastMenuTitle;
        lastMenuTitle = null;
        closeMenu(item);

        window.postMessage({ op: "ytmd-download-request", videoId, title }, "/");
    }

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("click", onClick, true);
    mountPlayerButton();

    const observer = new MutationObserver(() => {
        if (!document.getElementById(BTN_ID)) mountPlayerButton();
    });

    observer.observe(document.documentElement, { childList: true, subtree: true });

    window.__YTMD_DOWNLOADER__ = {
        cleanup() {
            window.removeEventListener("pointerdown", onPointerDown, true);
            window.removeEventListener("click", onClick, true);
            observer.disconnect();
            document.getElementById(BTN_ID)?.remove();
            document.getElementById(STYLE_ID)?.remove();
            delete window.__YTMD_DOWNLOADER__;
        }
    };
})
