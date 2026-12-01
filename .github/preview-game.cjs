// Browser Run adaptations of the original menu, controls, power-up and reporting
// assertions in check-game.cjs. The original CI entry point runs independently.
const assert = require("node:assert/strict");

const api = "https://challenges.cloudflare.com/turnstile/v0/api.js";
const googlePlayLoader = "https://apis.google.com/js/client.js?onload=googlePlayLoadCallback";
const networkMarkers = /google-analytics\.com|googletagmanager\.com|googlesyndication\.com|doubleclick\.net|api\.ipify\.org|freegeoip\.net|gamemonetize\.com|t\.poki\.io|UA-75350337-3|GoogleAnalyticsObject|\breportStats\b|\/(?:Traffic|Hosts|Referrers)\//i;

function allowedService(host) {
    return ["challenges.cloudflare.com", "apis.google.com", "accounts.google.com",
        "www.googleapis.com", "content.googleapis.com", "games.googleapis.com",
        "fiery-heat-3296.firebaseio.com", "auth.firebase.com", "multiplayer.scirra.com"].includes(host) ||
        /^s-[a-z0-9-]+\.firebaseio\.com$/.test(host);
}

function auditNetwork(page, origin, onResult) {
    const ownHost = new URL(origin).hostname;
    const hosts = new Set();
    const unexpected = new Set();
    const sockets = new Set();
    let reportedTraffic = false;
    function record(address, socket) {
        const u = new URL(address);
        if (u.hostname === ownHost || !["http:", "https:", "ws:", "wss:"].includes(u.protocol)) return;
        hosts.add(u.hostname);
        if (socket) sockets.add(u.hostname);
        const googleReport = u.hostname === "csi.gstatic.com" ||
            (u.hostname === "apis.google.com" && /\/(?:gen_204|js_error)(?:\/|$)/.test(u.pathname));
        if (!allowedService(u.hostname) || networkMarkers.test(address) || googleReport) {
            unexpected.add(u.origin + u.pathname.replace(/[A-Za-z0-9_=-]{32,}/g, "[redacted]"));
        }
    }
    function auditPayload(data) {
        if (typeof data !== "string") return;
        if (/\/(?:Traffic|Hosts|Referrers)\//.test(data) || /"a"\s*:\s*"s"[,}]/.test(data)) reportedTraffic = true;
    }
    page.context().on("request", request => {
        record(request.url(), false);
        const url = new URL(request.url());
        if (url.hostname.endsWith(".firebaseio.com")) {
            for (const [name, value] of url.searchParams) {
                // Firebase long polling carries encoded protocol messages in numbered segments.
                if (/^d\d+$/.test(name)) auditPayload(Buffer.from(value.replace(/\./g, "="), "base64url").toString());
            }
            auditPayload(request.postData());
        }
    });
    page.on("websocket", socket => {
        record(socket.url(), true);
        if (new URL(socket.url()).hostname.endsWith(".firebaseio.com")) {
            socket.on("framesent", frame => auditPayload(Buffer.isBuffer(frame.payload) ? frame.payload.toString() : frame.payload));
        }
    });
    return () => {
        console.log("Observed external hosts:", [...hosts].sort().join(", ") || "(none)");
        console.log("Observed WebSocket hosts:", [...sockets].sort().join(", ") || "(none)");
        const observations = { hosts: [...hosts].sort(), sockets: [...sockets].sort(),
            unexpected: [...unexpected], firebaseStatistics: reportedTraffic };
        onResult(observations);
        assert.deepEqual(observations.unexpected, []);
        assert.equal(reportedTraffic, false);
    };
}

async function waitForLayout(page, names, timeout = 30000) {
    await page.waitForFunction(choices => choices.includes(window.cr_getC2Runtime?.()?.running_layout?.name),
        names, { timeout });
}

async function usePowerUp(page, item, onEquipped) {
    // Fix only the pickup type and position so a random maze cannot put it out of reach.
    // The game handles the collision, equips the tank and responds to its normal fire key.
    const pickupId = await page.evaluate(({ tankType, frame }) => {
        const rt = window.cr_getC2Runtime();
        const tank = rt.types_by_index[tankType].instances[0];
        const pickup = rt.createInstance(rt.types_by_index[46], tank.layer, tank.x, tank.y);
        const sprite = pickup.type.plugin.acts;
        sprite.SetAnimFrame.call(pickup, frame);
        sprite.StopAnim.call(pickup);
        return pickup.uid;
    }, item);
    await page.waitForFunction(({ tankType, name, pickupId }) => {
        const rt = window.cr_getC2Runtime();
        return !rt.getObjectByUID(pickupId) && rt.types_by_index[tankType].instances[0]?.cur_animation.name === name;
    }, { ...item, pickupId }, { timeout: 12000 });
    await onEquipped(item.name);
    const existing = await page.evaluate(type => window.cr_getC2Runtime().types_by_index[type].instances
        .map(instance => instance.uid), item.projectile);
    for (let attempt = 0; attempt < 5; attempt++) {
        await page.keyboard.press(item.key, { delay: 90 });
        try {
            const shot = await page.waitForFunction(({ type, existing }) => window.cr_getC2Runtime().types_by_index[type]
                .instances.find(instance => !existing.includes(instance.uid))?.uid,
                { type: item.projectile, existing }, { timeout: 1300 });
            console.log("Picked up and activated through keyboard:", item.name);
            return { weapon: item.name, pickupId, equipped: true, key: item.key, projectileUid: await shot.jsonValue() };
        } catch (error) {
            if (error.name !== "TimeoutError" || attempt === 4) throw error;
        }
    }
}

async function enterLocalMode(page, count, origin, { onMenu, onReady }) {
    const match = count + " Player";
    const controls = match + " Control";
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await waitForLayout(page, ["Menu"], 60000);
    await onMenu();
    const buttonPoint = await page.evaluate(label => {
        const rt = window.cr_getC2Runtime();
        const inst = rt.types_by_index.flatMap(type => type.instances)
            .find(i => i.text === label && i.layer?.name === "Main");
        if (!inst) throw new Error("Could not locate menu option " + label);
        inst.update_bbox();
        const x = (inst.bbox.left + inst.bbox.right) / 2;
        const y = (inst.bbox.top + inst.bbox.bottom) / 2;
        const box = rt.canvas.getBoundingClientRect();
        return {
            x: box.left + inst.layer.layerToCanvas(x, y, true) / rt.devicePixelRatio,
            y: box.top + inst.layer.layerToCanvas(x, y, false) / rt.devicePixelRatio
        };
    }, match);
    for (let attempt = 0; attempt < 8; attempt++) {
        await page.touchscreen.tap(buttonPoint.x, buttonPoint.y);
        try {
            await waitForLayout(page, [controls, match], 1200);
            break;
        } catch (error) {
            if (error.name !== "TimeoutError" || attempt === 7) throw error;
        }
    }
    const layout = await page.evaluate(() => window.cr_getC2Runtime().running_layout.name);
    if (layout === controls) {
        const bindings = await page.evaluate(players => {
            const rt = window.cr_getC2Runtime();
            return Array.from({ length: players }, (_, i) => {
                const variable = rt.all_global_vars.find(v => v.name === "P" + (i + 1) + "Fire_");
                return variable.getValue();
            });
        }, count);
        const keys = { 17: "Control", 46: "Delete", 77: "m", 81: "q", 89: "y", 96: "Numpad0" };
        console.log("Ready bindings:", bindings);
        await onReady(bindings);
        for (const code of bindings) {
            assert.ok(keys[code], "unrecognised default fire binding " + code);
            if (code === 96) {
                // Chrome maps Numpad0 to Insert when the hosted keyboard has Num Lock off.
                // Send the native VK_NUMPAD0 press and release expected by Construct 2.
                const session = await page.context().newCDPSession(page);
                const keypad = { key: "0", code: "Numpad0", windowsVirtualKeyCode: 96,
                    nativeVirtualKeyCode: 96, location: 3, isKeypad: true };
                try {
                    await session.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...keypad });
                    await session.send("Input.dispatchKeyEvent", { type: "keyUp", ...keypad });
                } finally {
                    await session.detach();
                }
            } else {
                await page.keyboard.press(keys[code], { delay: 80 });
            }
        }
        await waitForLayout(page, [match]);
    }
    await page.waitForFunction(() => window.cr_getC2Runtime().types_by_index[0].instances.length > 0);
}

async function checkMenu(page) {
    const title = "Tank Trouble 2 - Play Online";
    assert.equal(await page.title(), title);
    assert.equal(await page.locator('meta[name="author"]').getAttribute("content"), "𝒍𝒊𝒍𝒚");
    assert.equal(await page.locator('meta[property="og:title"]').getAttribute("content"), title);
    const ld = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    assert.equal(ld.author.name, "𝒍𝒊𝒍𝒚");
    assert.equal(await page.locator("article[hidden]").isVisible(), false);
    assert.equal(await page.locator("#c2canvas").isVisible(), true);
    const services = await page.evaluate(() => ({
        analytics: typeof window.ga,
        firebase: typeof window.Firebase?.prototype?.on,
        multiplayer: typeof window.C2Multiplayer,
        googlePlay: typeof window.googlePlayLoadCallback
    }));
    assert.deepEqual(services, {
        analytics: "undefined", firebase: "function", multiplayer: "function", googlePlay: "function"
    });
    await page.waitForFunction(() => typeof window.gapi?.config?.get === "function",
        undefined, { timeout: 45000 });
    const reportingOptions = ["csi/rate", "gen204logger/rate", "report/rate",
        "debug/reportExceptionRate", "signInDeprecation/rate"];
    const rates = await page.evaluate(options => options.map(key => window.gapi.config.get(key)), reportingOptions);
    assert.deepEqual(rates, reportingOptions.map(() => 0));
    console.log("Google Play client loaded; effective reporting rates:", rates.join(", "));
    return Object.fromEntries(reportingOptions.map((key, i) => [key, rates[i]]));
}

module.exports = { auditNetwork, checkMenu, enterLocalMode, usePowerUp, api, googlePlayLoader };
