/* The classic runtime reads the canvas and container IDs from the page. */
(function () {
    "use strict";

    if (window.location.protocol === "file:") {
        window.alert("Serve this folder over HTTP or HTTPS to play Tank Trouble 2.");
        return;
    }

    // The Google Play plugin inserts its loader while creating the game runtime.
    // Set the Google client's reporting options before it can sample this visit.
    window.___gcfg = {
        csi: { rate: 0 },
        gen204logger: { rate: 0 },
        report: { rate: 0 },
        debug: { reportExceptionRate: 0 },
        signInDeprecation: { rate: 0 }
    };

    jQuery(function () {
        cr_createRuntime("c2canvas");
    });

    function updateVisibility() {
        var hidden = document.hidden || document.mozHidden ||
            document.webkitHidden || document.msHidden;
        cr_setSuspended(Boolean(hidden) || window.TankShell.hasPanel());
    }

    ["visibilitychange", "mozvisibilitychange", "webkitvisibilitychange",
        "msvisibilitychange"].forEach(function (eventName) {
        document.addEventListener(eventName, updateVisibility, false);
    });

    if ("serviceWorker" in navigator) {
        navigator.serviceWorker.register("sw.js", { scope: "./" }).catch(function (error) {
            console.warn("Could not register the game service worker.", error);
        });
    }
}());
