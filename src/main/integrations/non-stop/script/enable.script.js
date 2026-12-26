// Auto-confirms the "Continue watching?" prompt and resumes playback
(function () {
    if (window.__YTMD_NONSTOP__) return;

    const RENDERER_SELECTOR = "ytmusic-you-there-renderer";
    const POPUP_CONTAINER_SELECTOR = "ytmusic-popup-container";
    let observer = null;
    let fallbackInterval = null;
    let handling = false;

    function isVisible(el) {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
    }

    function confirmAndResume() {
        if (handling) return;
        const renderer = document.querySelector(RENDERER_SELECTOR);
        if (!renderer || !isVisible(renderer)) return;

        handling = true;
        try {
            const confirmButton =
            renderer.querySelector("#confirm-button button, #confirm-button") ||
            renderer.querySelector("yt-button-renderer button, yt-button-renderer") ||
            renderer.querySelector("tp-yt-paper-button, button");

            if (confirmButton && typeof confirmButton.click === "function") {
                confirmButton.click();
            } else {
                const dialog = renderer.closest("tp-yt-paper-dialog");
                if (dialog && typeof dialog.close === "function") {
                    dialog.close();
                }
            }

            const video = document.querySelector("video");
            if (video && video.paused) {
                video.play().catch(() => {});
            }
            console.log("[NonStop] Auto-confirmed 'Continue watching' prompt");
        } finally {
            setTimeout(() => {
                handling = false;
            }, 500);
        }
    }

    function onPopupOpened(event) {
        if (event?.detail?.nodeName === "YTMUSIC-YOU-THERE-RENDERER") {
            setTimeout(confirmAndResume, 50);
        }
    }

    document.addEventListener("yt-popup-opened", onPopupOpened);

    const target = document.querySelector(POPUP_CONTAINER_SELECTOR) || document.body || document.documentElement;
    observer = new MutationObserver(() => {
        confirmAndResume();
    });
    observer.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["opened", "aria-hidden", "style"]
    });

    fallbackInterval = setInterval(confirmAndResume, 5000);

    window.__YTMD_NONSTOP__ = {
        cleanup() {
            document.removeEventListener("yt-popup-opened", onPopupOpened);
            if (observer) {
                observer.disconnect();
                observer = null;
            }
            if (fallbackInterval !== null) {
                clearInterval(fallbackInterval);
                fallbackInterval = null;
            }
            delete window.__YTMD_NONSTOP__;
        }
    };
})
