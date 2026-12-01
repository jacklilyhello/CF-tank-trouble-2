/* The classic runtime reads the canvas and container IDs from the page. */
(function () {
    "use strict";

    if (window.location.protocol === "file:") {
        window.alert("Serve this folder over HTTP or HTTPS to play Tank Trouble 2.");
        return;
    }

    jQuery(function () {
        cr_createRuntime("c2canvas");
    });

    function updateVisibility() {
        var hidden = document.hidden || document.mozHidden ||
            document.webkitHidden || document.msHidden;
        cr_setSuspended(Boolean(hidden));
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
