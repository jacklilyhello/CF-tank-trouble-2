const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright-core");

const site = "http://127.0.0.1:8173/";
const profile = "https://www.lily.lat/";
const api = "https://challenges.cloudflare.com/turnstile/v0/api.js";
const googlePlayLoader = "https://apis.google.com/js/client.js?onload=googlePlayLoadCallback";
const manifest = fs.readFileSync("appmanifest.json", "utf8");
const list = JSON.parse(manifest);
const html = fs.readFileSync("index.html", "utf8").trimEnd();

assert.equal(html.split("\n").length, 323);
assert.ok(!manifest.endsWith("\n"));
assert.deepEqual(
    [list.name, list.short_name, list.start_url, list.display, list.orientation],
    ["TankTrouble 2", "TankTrouble 2", "index.html", "fullscreen", "landscape"]
);
assert.ok(!Object.hasOwn(list, "description"));
assert.deepEqual(list.icons.map(i => [i.sizes, i.src, i.type]),
    [16, 32, 128, 144, 256].map(n => [n + "x" + n, "icon-" + (n === 144 ? 256 : n) + ".png", "image/png"]));
for (const icon of list.icons) {
    const png = fs.readFileSync(icon.src);
    const size = Number(icon.src.match(/\d+/)[0]);
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
}
const project = JSON.parse(fs.readFileSync("data.js", "utf8")).project;
const scenes = project[5].filter(layout => layout[6].some(layer =>
    layer[14].some(instance => instance[5][0] === profile)));
assert.equal(scenes.length, 9);
const leaves = project.flat(Infinity);
assert.equal(leaves.filter(value => value === profile).length, 9);
assert.ok(leaves.includes("Loading...// " + profile));
assert.ok(leaves.includes("The game is loading...\n Thank you for playing!\n " + profile));

const cache = fs.readFileSync("offline.appcache", "utf8").split("CACHE:\n")[1].split("\nNETWORK:")[0];
for (const line of cache.trim().split("\n")) {
    assert.ok(fs.statSync(decodeURIComponent(line)).isFile(), line);
}
for (const effect of project[7]) {
    if (typeof effect?.[0] === "string" && /\.(ogg|m4a)$/.test(effect[0])) {
        assert.ok(fs.statSync("media/" + effect[0]).size > 0, effect[0]);
    }
}
console.log("Checked profile text, manifest, game audio and offline cache entries.");

const path = require("node:path");
const { execFileSync } = require("node:child_process");
const networkMarkers = /google-analytics\.com|googletagmanager\.com|googlesyndication\.com|doubleclick\.net|api\.ipify\.org|freegeoip\.net|gamemonetize\.com|t\.poki\.io|UA-75350337-3|GoogleAnalyticsObject|\breportStats\b|\/(?:Traffic|Hosts|Referrers)\//i;

function checkProductionFiles() {
    const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0");
    for (const filename of tracked) {
        if (filename.startsWith(".github/") || !/\.(js|css|html|json|appcache)$/.test(filename)) continue;
        const source = fs.readFileSync(filename, "utf8");
        assert.doesNotMatch(source, networkMarkers, filename);
    }
    for (const filename of ["fonts/lato.css", "fonts/source-sans-pro.css"]) {
        const css = fs.readFileSync(filename, "utf8");
        for (const [, url] of css.matchAll(/url\(([^)]+)\)/g)) {
            assert.match(url, /^[\w.-]+\.woff2$/);
            assert.equal(fs.readFileSync(path.join("fonts", url)).subarray(0, 4).toString(), "wOF2");
        }
    }
    const libraries = fs.readFileSync("js/eb14e23ad0e87289c77974272595d71e7b61790f.js", "utf8");
    assert.deepEqual([...libraries.matchAll(/"((?:stun|turn|turns):[^"]+)"/g)].map(m => m[1]),
        ["", "1", "2", "3", "4"].map(id => "stun:stun" + id + ".l.google.com:19302"));
    assert.ok(leaves.includes("https://fiery-heat-3296.firebaseio.com/"));
    assert.ok(libraries.includes("auth.firebase.com"));
    assert.ok(leaves.includes("wss://multiplayer.scirra.com"));
    assert.ok(fs.readFileSync("js/c2runtime.js", "utf8")
        .includes(googlePlayLoader));
    const servers = JSON.parse(fs.readFileSync("multiplayer-servers.json", "utf8"));
    assert.deepEqual(servers.server_list.map(s => s.url), ["wss://multiplayer.scirra.com"]);
}

function allowedService(host) {
    return ["challenges.cloudflare.com", "apis.google.com", "accounts.google.com",
        "www.googleapis.com", "content.googleapis.com", "games.googleapis.com",
        "fiery-heat-3296.firebaseio.com", "auth.firebase.com", "multiplayer.scirra.com"].includes(host) ||
        /^s-[a-z0-9-]+\.firebaseio\.com$/.test(host);
}

function auditNetwork(page, origin = site, onResult) {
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
        if (onResult) onResult(observations);
        assert.deepEqual(observations.unexpected, []);
        assert.equal(reportedTraffic, false);
        return observations;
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
    if (onEquipped) await onEquipped(item.name);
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

async function enterLocalMode(page, count, origin = site, { onMenu, onReady } = {}) {
    const match = count + " Player";
    const controls = match + " Control";
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await waitForLayout(page, ["Menu"], 60000);
    if (onMenu) await onMenu();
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
        if (onReady) await onReady(bindings);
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

async function playLocalMode(page, count) {
    await enterLocalMode(page, count);
    if (count === 1) {
        // Observe game state without creating entities or bypassing the normal controls.
        await page.evaluate(() => {
            window.shotsDuringCheck = false;
            const detectShot = () => {
                const rt = window.cr_getC2Runtime();
                if ([49, 50, 55].some(i => rt.types_by_index[i].instances.length)) {
                    window.shotsDuringCheck = true;
                } else {
                    requestAnimationFrame(detectShot);
                }
            };
            requestAnimationFrame(detectShot);
        });
        const deadline = Date.now() + 18000;
        while (Date.now() < deadline && !await page.evaluate(() => window.shotsDuringCheck)) {
            await page.keyboard.press("m", { delay: 90 });
            await page.waitForTimeout(200);
        }
        assert.equal(await page.evaluate(() => window.shotsDuringCheck), true, "normal fire control must create a projectile");
    }
    if (count === 2) {
        await usePowerUp(page, { name: "Mines", frame: 5, tankType: 0, key: "m", projectile: 48 });
        await usePowerUp(page, { name: "HomingMissile", frame: 3, tankType: 9, key: "q", projectile: 54 });
    }
    console.log("Reached local match via menu and controls:", count + " Player");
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

async function play() {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN,
        args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
    });
    try {
        const page = await browser.newPage({ viewport: { width: 965, height: 644 }, hasTouch: true });
        const reportNetwork = auditNetwork(page);
        const errors = [];
        const missing = [];
        let requestedAPI = false;
        let requestedGooglePlay = false;
        let apiStatus;
        page.on("request", request => {
            if (request.url() === api) requestedAPI = true;
            if (request.url() === googlePlayLoader) requestedGooglePlay = true;
        });
        page.on("response", response => {
            if (response.url() === api) apiStatus = response.status();
            if (response.url().startsWith(site) && response.status() >= 400) {
                missing.push(response.status() + " " + response.url());
            }
        });
        // Desktop Chrome does not support the classic game's optional orientation lock.
        const desktopOrientationMessages = new Set([
            "A call to screen.orientation.lock() or screen.orientation.unlock() canceled this call.",
            "screen.orientation.lock() is not available on this device."
        ]);
        page.on("pageerror", error => {
            if (desktopOrientationMessages.has(error.message)) {
                console.log("Desktop orientation API:", error.message);
            } else {
                errors.push(error.message);
            }
        });
        await page.goto(site, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => window.cr_getC2Runtime?.()?.running_layout?.name === "Menu",
            undefined, { timeout: 60000 });
        await checkMenu(page);
        assert.equal(requestedAPI, true);
        assert.equal(requestedGooglePlay, true);
        try {
            for (const count of [1, 2, 3, 4]) await playLocalMode(page, count);
        } catch (error) {
            const last = await page.evaluate(() => {
                const rt = window.cr_getC2Runtime?.();
                return { layout: rt?.running_layout?.name, ready: rt?.all_global_vars
                    .filter(v => /^KeyP[1-4]$/.test(v.name)).map(v => [v.name, v.getValue()]) };
            });
            console.log("Last game state", last, "page errors", errors, "missing", missing);
            throw error;
        } finally {
            reportNetwork();
        }
        assert.deepEqual(errors, []);
        assert.deepEqual(missing, []);
        console.log("Chrome started the Menu layout. Turnstile SDK request observed. HTTP status", apiStatus ?? "not received yet");
    } finally {
        await browser.close();
    }
}
module.exports = { auditNetwork, checkMenu, checkProductionFiles, enterLocalMode, usePowerUp, api, googlePlayLoader };

if (require.main === module) {
    checkProductionFiles();
    play().catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
}
