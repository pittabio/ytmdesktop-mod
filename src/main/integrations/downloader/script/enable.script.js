(function () {
    if (window.__YTMD_DOWNLOADER__) return;

    const ORIGIN = "https://music.youtube.com/";
    const ID_RE = /^[\w-]{11}$/;
    const ITEM_TAG = "ytmusic-menu-service-item-download-renderer";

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
        const item = e.composedPath().find(n => n.localName === ITEM_TAG);
        if (!item) return;

//        e.preventDefault();
//        e.stopImmediatePropagation();
//
//        const videoId = videoIdFromData(item) ?? videoIdFromPopupLinks(item);
//        closeMenu(item);
//
//        if (!videoId) {
//            console.warn("[Downloader] No videoId found for this menu item (playlists/albums are not supported yet)");
//            return;
//        }

        const videoId = videoIdFromData(item) ?? videoIdFromPopupLinks(item);
        // Without a video id (albums, playlists) let YouTube Music handle the click
        if (!videoId) return;

        e.preventDefault();
        e.stopImmediatePropagation();
        closeMenu(item);

        window.postMessage({ op: "ytmd-download-request", videoId }, "/");
    }

    window.addEventListener("click", onClick, true);

    window.__YTMD_DOWNLOADER__ = {
        cleanup() {
            window.removeEventListener("click", onClick, true);
            delete window.__YTMD_DOWNLOADER__;
        }
    };
})
