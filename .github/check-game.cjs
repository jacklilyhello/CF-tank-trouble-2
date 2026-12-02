const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright-core");

const site = "http://127.0.0.1:8173/";
const api = "https://challenges.cloudflare.com/turnstile/v0/api.js";
const googlePlayLoader = "https://apis.google.com/js/client.js?onload=googlePlayLoadCallback";
const manifest = fs.readFileSync("appmanifest.json", "utf8");
const list = JSON.parse(manifest);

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
const leaves = project.flat(Infinity);

const cache = fs.readFileSync("offline.appcache", "utf8").split("CACHE:\n")[1].split("\nNETWORK:")[0];
for (const line of cache.trim().split("\n")) {
    assert.ok(fs.statSync(decodeURIComponent(line)).isFile(), line);
}
for (const effect of project[7]) {
    if (typeof effect?.[0] === "string" && /\.(ogg|m4a)$/.test(effect[0])) {
        assert.ok(fs.statSync("media/" + effect[0]).size > 0, effect[0]);
    }
}
console.log("Checked the manifest, game audio and offline cache entries.");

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

function auditNetwork(page) {
    const hosts = new Set();
    const unexpected = new Set();
    const sockets = new Set();
    let reportedTraffic = false;
    function record(address, socket) {
        const u = new URL(address);
        if (u.hostname === "127.0.0.1" || !["http:", "https:", "ws:", "wss:"].includes(u.protocol)) return;
        hosts.add(u.hostname);
        if (socket) sockets.add(u.hostname);
        const googleReport = u.hostname === "csi.gstatic.com" ||
            (u.hostname === "apis.google.com" && /\/(?:gen_204|js_error)(?:\/|$)/.test(u.pathname));
        if (!allowedService(u.hostname) || networkMarkers.test(address) || googleReport) {
            unexpected.add(u.origin + u.pathname);
        }
    }
    function auditPayload(data) {
        if (typeof data !== "string") return;
        if (/\/(?:Traffic|Hosts|Referrers)\//.test(data) || /"a"\s*:\s*"s"[,}]/.test(data)) reportedTraffic = true;
    }
    page.context().on("request", request => {
        record(request.url(), false);
        if (request.method() === "POST" && new URL(request.url()).hostname.endsWith("firebaseio.com")) {
            auditPayload(request.postData());
        }
    });
    page.on("websocket", socket => {
        record(socket.url(), true);
        socket.on("framesent", frame => auditPayload(frame.payload));
    });
    return () => {
        console.log("Observed external hosts:", [...hosts].sort().join(", ") || "(none)");
        console.log("Observed WebSocket hosts:", [...sockets].sort().join(", ") || "(none)");
        assert.deepEqual([...unexpected], []);
        assert.equal(reportedTraffic, false);
    };
}

async function waitForLayout(page, names, timeout = 30000) {
    await page.waitForFunction(choices => choices.includes(window.cr_getC2Runtime?.()?.running_layout?.name),
        names, { timeout });
}

checkProductionFiles();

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
            if (request.url().split("?")[0] === api) requestedAPI = true;
            if (request.url() === googlePlayLoader) requestedGooglePlay = true;
        });
        page.on("response", response => {
            if (response.url().split("?")[0] === api) apiStatus = response.status();
            if (response.url().startsWith(site) && !new URL(response.url()).pathname.startsWith("/api/") && response.status() >= 400) {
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
        assert.equal(requestedAPI, true);
        await page.waitForFunction(() => typeof window.gapi?.config?.get === "function",
            undefined, { timeout: 45000 });
        assert.equal(requestedGooglePlay, true);
        const reportingOptions = ["csi/rate", "gen204logger/rate", "report/rate",
            "debug/reportExceptionRate", "signInDeprecation/rate"];
        const rates = await page.evaluate(options => options.map(key => window.gapi.config.get(key)), reportingOptions);
        assert.deepEqual(rates, reportingOptions.map(() => 0));
        console.log("Google Play client loaded; effective reporting rates:", rates.join(", "));
        const help = page.locator("#game-help");
        await help.click();
        assert.equal(await page.locator('[data-bind="P3Fire_"]').isVisible(), true);
        assert.equal(await page.locator("#game-version").getAttribute("href"), "https://github.com/jacklilyhello/CF-tank-trouble-2/");
        const home = page.locator("#game-home");
        assert.equal(await home.getAttribute("href"), "https://www.lily.lat/");
        assert.equal(await home.textContent(), "𝙏𝘼𝙉𝙆 𝙏𝙍𝙊𝙐𝘽𝙇𝙀 𝟮");
        assert.equal(await home.evaluate(el => getComputedStyle(el).color), "rgb(0, 0, 0)");
        await page.locator("#game-back").click();
        await waitForLayout(page, ["Menu"]);
        reportNetwork();
        // Real match credentials, controls and weapon regression are exercised by the
        // Cloudflare preview suite. This static origin intentionally has no Worker API.
        assert.deepEqual(errors, []);
        assert.deepEqual(missing, []);
        console.log("Chrome started the Menu layout. Turnstile SDK request observed. HTTP status", apiStatus ?? "not received yet");
    } finally {
        await browser.close();
    }
}
play().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
