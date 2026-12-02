(() => {
    "use strict";

    const $ = id => document.getElementById(id);
    const shell = $("game-shell");
    const canvasDiv = $("c2canvasdiv");
    const canvas = $("c2canvas");
    const ui = $("game-ui");
    const panel = $("game-panel");
    const dialog = panel.querySelector("[role=dialog]");
    const status = $("panel-status");
    const fullscreen = $("game-fullscreen");
    const {language, text, guestName, errorMessage} = TankUIText;
    const blockedUntilRelease = new Set();
    const titles = {settings:text.help, verify:text.matchTitle, ranking:text.ranking};
    let visit = null;
    let widget = null;
    let allowedMode = 0;
    let nextPage = null;
    let sdkFailed = false;

    function clearInput(rt) {
        rt?.onWindowBlur();
        document.activeElement?.blur();
    }

    function removeWidget() {
        if (widget !== null) {
            window.turnstile?.remove(widget);
            widget = null;
        }
    }

    function resetPanel() {
        visit?.abort();
        visit = null;
        removeWidget();
        nextPage = null;
        status.textContent = "";
        for (const id of ["settings-view", "verify-view", "ranking-view", "settings-actions",
            "game-version", "verify-retry", "ranking-retry", "ranking-more"]) $(id).hidden = true;
    }

    function closePanel() {
        resetPanel();
        panel.hidden = true;
        delete panel.dataset.view;
        canvasDiv.inert = false;
        canvas.focus({preventScroll:true});
        cr_setSuspended(document.hidden);
    }

    function show(view) {
        clearInput(cr_getC2Runtime());
        resetPanel();
        visit = new AbortController();
        cr_setSuspended(true);
        canvasDiv.inert = true;
        panel.hidden = false;
        panel.dataset.view = view;
        $("panel-title").textContent = titles[view];
        $(view + "-view").hidden = false;
        dialog.focus({preventScroll:true});
        return visit.signal;
    }

    function openSettings(binding) {
        show("settings");
        $("game-version").textContent = "V " + cr_getC2Runtime().versionstr;
        $("game-version").hidden = false;
        $("settings-actions").hidden = false;
        TankControls.open(binding);
    }

    async function loadScores(signal, cursor) {
        $("ranking-more").hidden = true;
        $("ranking-retry").hidden = true;
        status.textContent = text.rankingLoading;
        try {
            const {entries, nextCursor} = await TankMatch.leaderboard(cursor);
            if (signal.aborted) return;
            const rows = $("ranking-rows");
            for (const entry of entries) {
                const row = rows.insertRow();
                for (const value of [rows.rows.length, guestName(String(entry.name)), entry.score]) {
                    row.insertCell().textContent = String(value);
                }
            }
            $("ranking-table").hidden = rows.rows.length === 0;
            status.textContent = rows.rows.length ? "" : text.rankingEmpty;
            nextPage = nextCursor;
            $("ranking-more").hidden = !nextCursor;
        } catch (error) {
            if (signal.aborted) return;
            status.textContent = errorMessage(error.message, text.rankingFailed);
            $("ranking-retry").hidden = false;
        }
    }

    function openRanking() {
        const signal = show("ranking");
        $("ranking-rows").replaceChildren();
        $("ranking-table").hidden = true;
        void loadScores(signal);
    }

    // Only matches requiring verification wait for the SDK preloaded by the menu.
    async function getWidgetAPI(signal) {
        if (!window.turnstile && sdkFailed) {
            const old = document.querySelector('script[src^="https://challenges.cloudflare.com/turnstile/"]');
            const fresh = document.createElement("script");
            fresh.src = old.src;
            fresh.async = true;
            old.replaceWith(fresh);
            sdkFailed = false;
        }
        const deadline = performance.now() + 15000;
        while (!window.turnstile?.render) {
            if (signal.aborted) throw new DOMException("已取消", "AbortError");
            if (performance.now() > deadline) {
                sdkFailed = true;
                throw new Error("验证组件加载失败，请重试。");
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        return window.turnstile;
    }

    function verify(rt, destination, mode) {
        const signal = show("verify");
        $("verify-mode").textContent = text.mode(mode);
        $("verify-retry").onclick = () => verify(rt, destination, mode);
        $("verify-retry").textContent = text.retry;
        status.textContent = text.matchStarting;
        let submitting = false;
        const fail = message => {
            if (signal.aborted) return;
            status.textContent = message;
            $("verify-retry").hidden = false;
        };
        const start = async token => {
            if (submitting || signal.aborted) return;
            submitting = true;
            try {
                await TankMatch.start(mode, token, signal);
                if (signal.aborted) return;
                allowedMode = mode;
                rt.changelayout = destination;
                closePanel();
            } catch (error) {
                fail(errorMessage(error.message, text.matchFailed));
            }
        };
        (async () => {
            try {
                const config = await TankMatch.config(mode, signal);
                if (signal.aborted) return;
                if (!config.verificationRequired) {
                    await start();
                    return;
                }
                $("panel-title").textContent = text.verifyTitle;
                $("verify-retry").textContent = text.verifyRetry;
                status.textContent = text.verifyLoading;
                const api = await getWidgetAPI(signal);
                if (signal.aborted) return;
                $("verify-mode").textContent = text.mode(mode) + (config.test ? " · " + text.verifyTest : "");
                status.textContent = text.verifyPrompt;
                widget = api.render($("turnstile-widget"), {
                    sitekey: config.sitekey, action: config.action, cData: config.challenge,
                    theme: "light", size: "flexible", retry: "never", language,
                    callback: token => {
                        if (signal.aborted) return;
                        status.textContent = text.verifyConfirming;
                        void start(token);
                    },
                    "refresh-expired": "manual",
                    "error-callback": () => { fail(text.verifyFailed); return true; },
                    "expired-callback": () => fail(text.verifyExpired),
                    "timeout-callback": () => fail(text.verifyTimeout)
                });
            } catch (error) {
                fail(errorMessage(error.message, text.serviceUnavailable));
            }
        })();
    }

    function returnToMenu() {
        const rt = cr_getC2Runtime();
        if (!rt?.running_layout) return;
        clearInput(rt);
        allowedMode = 0;
        TankMatch.end();
        $("game-notice").textContent = "";
        if (rt.running_layout.name !== "Menu") {
            // Discard match countdowns while preserving the menu's own loading sequence.
            rt.system.waits.length = 0;
            rt.timescale = 1;
            for (const g of rt.allGroups) g.setGroupActive(g.initially_activated);
            const matchState = /^(?:KeyP[1-4]|Paused|GameMode|UpdateScores|(?:Red|Green|Blue|Orange)(?:Score|Fired|Death|RCM)|AIStatus|AIComplete|AILOS|FailedToFindTarget)$/;
            for (const v of rt.all_global_vars) if (matchState.test(v.name)) v.setValue(v.initial);
            // Ready guards and life/kill counters are static locals of a match.
            for (const v of rt.all_local_vars) {
                if (v.is_static && ["newround", "stats"].includes(v.parent.group_name)) v.setValue(v.initial);
            }
            rt.changelayout = rt.layouts.Menu;
        } else {
            rt.changelayout = null;
        }
        closePanel();
    }

    function allowLayout(rt, destination) {
        const match = /^([1-4]) Player(?: Control)?$/.exec(destination.name);
        if (!match || allowedMode === Number(match[1])) return true;
        if (panel.hidden) verify(rt, destination, Number(match[1]));
        return false;
    }

    function layoutStarted(rt) {
        TankControls.apply(rt);
        if (rt.running_layout.name === "Menu") {
            allowedMode = 0;
            TankMatch.end();
        }
        ui.hidden = false;
    }

    function nativeFullscreen() { return document.fullscreenElement || document.webkitFullscreenElement; }
    function resize() {
        const rt = cr_getC2Runtime();
        if (rt?.running_layout) rt.setSize(window.innerWidth, window.innerHeight, true);
    }
    function fullscreenChanged() {
        const active = nativeFullscreen() === shell || shell.classList.contains("viewport-fullscreen");
        fullscreen.textContent = active ? text.exitFullscreen : text.fullscreen;
        fullscreen.setAttribute("aria-pressed", String(active));
        requestAnimationFrame(resize);
    }
    async function enterFullscreen() {
        const request = shell.requestFullscreen || shell.webkitRequestFullscreen;
        if (request) {
            try { await request.call(shell); }
            catch { shell.classList.add("viewport-fullscreen"); }
        } else shell.classList.add("viewport-fullscreen");
        fullscreenChanged();
    }
    async function exitFullscreen() {
        if (nativeFullscreen()) {
            const exit = document.exitFullscreen || document.webkitExitFullscreen;
            try { await exit.call(document); } catch { /* A native Esc exit may have completed. */ }
        }
        shell.classList.remove("viewport-fullscreen");
        fullscreenChanged();
    }

    $("game-help").addEventListener("click", () => openSettings());
    $("game-ranking").addEventListener("click", openRanking);
    $("ranking-retry").addEventListener("click", () => loadScores(visit.signal, nextPage));
    $("ranking-more").addEventListener("click", () => loadScores(visit.signal, nextPage));
    $("game-back").addEventListener("click", returnToMenu);
    fullscreen.addEventListener("click", async () => {
        if (nativeFullscreen() || shell.classList.contains("viewport-fullscreen")) await exitFullscreen();
        else await enterFullscreen();
        if (panel.hidden) canvas.focus({preventScroll:true});
    });
    document.addEventListener("fullscreenchange", fullscreenChanged);
    document.addEventListener("webkitfullscreenchange", fullscreenChanged);
    window.addEventListener("resize", resize);
    window.addEventListener("tank-ranking-error", e => {
        $("game-notice").textContent = errorMessage(e.detail.message, text.rankingRoundFailed);
    });

    // Construct's keyboard, touch and mouse plugins also listen on document.
    // Keep the original form inputs editable and overlay taps outside that path.
    for (const name of ["touchstart", "touchmove", "touchend", "touchcancel", "pointerdown", "pointerup",
        "pointermove", "pointercancel", "mousedown", "mousemove", "mouseup", "click", "dblclick", "wheel"]) {
        ui.addEventListener(name, e => e.stopPropagation());
    }
    window.addEventListener("focusin", e => {
        if (e.target instanceof Element && e.target.matches("#c2canvasdiv input, #c2canvasdiv textarea")) {
            cr_getC2Runtime()?.onWindowBlur();
        }
    });
    function isolateKeyboard(e) {
        const target = e.target;
        const form = target instanceof Element && target.matches("input, select, textarea, [contenteditable=true]");
        const control = target instanceof Element && target.closest("#game-ui button, #game-ui a");
        const down = e.type === "keydown";
        const id = e.code || String(e.keyCode);
        if (!down && blockedUntilRelease.delete(id)) { e.stopImmediatePropagation(); return; }
        if (down && blockedUntilRelease.has(id)) { e.stopImmediatePropagation(); return; }
        if (down && panel.dataset.view === "settings" && TankControls.keydown(e)) {
            blockedUntilRelease.add(id);
            e.stopImmediatePropagation();
            return;
        }
        if (down && e.key === "Escape" && (nativeFullscreen() || shell.classList.contains("viewport-fullscreen"))) {
            void exitFullscreen();
            blockedUntilRelease.add(id);
            e.stopImmediatePropagation();
            return;
        }
        if (!panel.hidden || form || control) {
            e.stopImmediatePropagation();
            if (down) {
                blockedUntilRelease.add(id);
                if (form && e.key === "Enter" && !e.isComposing && target.matches("#c2canvasdiv input[type=text]")) {
                    e.preventDefault();
                    target.blur();
                }
                if (e.key === "Escape" && !panel.hidden) {
                    e.preventDefault();
                    if (panel.dataset.view === "verify") returnToMenu();
                    else closePanel();
                }
            }
        }
    }
    window.addEventListener("keydown", isolateKeyboard, true);
    window.addEventListener("keyup", isolateKeyboard, true);
    window.addEventListener("blur", () => blockedUntilRelease.clear());
    window.TankShell = Object.freeze({allowLayout, layoutStarted, openSettings, closePanel,
        enterFullscreen, exitFullscreen, hasPanel: () => !panel.hidden});
})();
