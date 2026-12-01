const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright-core");

const site = "http://127.0.0.1:8173/";
const profile = "https://www.lily.lat/";
const api = "https://challenges.cloudflare.com/turnstile/v0/api.js";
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

async function play() {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN,
        args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
    });
    try {
        const page = await browser.newPage({ viewport: { width: 965, height: 644 } });
        const errors = [];
        const missing = [];
        let requestedAPI = false;
        let apiStatus;
        page.on("request", request => {
            if (request.url() === api) requestedAPI = true;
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
        const title = "Tank Trouble 2 - Play Online";
        assert.equal(await page.title(), title);
        assert.equal(await page.locator('meta[name="author"]').getAttribute("content"), "𝒍𝒊𝒍𝒚");
        assert.equal(await page.locator('meta[property="og:title"]').getAttribute("content"), title);
        const ld = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
        assert.equal(ld.author.name, "𝒍𝒊𝒍𝒚");
        assert.equal(await page.locator("article[hidden]").isVisible(), false);
        assert.equal(await page.locator("#c2canvas").isVisible(), true);
        assert.equal(requestedAPI, true);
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
