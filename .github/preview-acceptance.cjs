const assert = require('node:assert/strict');
const { readPreviewTarget, gameFiles, contentTypes, sha256 } = require('./check-preview-files.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { auditNetwork, checkMenu, checkProductionFiles, enterLocalMode, usePowerUp, api, googlePlayLoader } = require('./check-game.cjs');

const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
const site = readPreviewTarget(event);
const sha = process.env.EXPECTED_SHA;
assert.match(sha, /^[0-9a-f]{40}$/);
const directory = process.env.EVIDENCE_DIR;
fs.mkdirSync(directory, { recursive: true });
const report = {
    preview: site.href, expectedCommit: sha, started: new Date().toISOString(), engine: 'Cloudflare Browser Run (CDP)',
    checks: [], failures: [], modes: [], weapons: [], requests: [], sockets: [], consoleErrors: [], pageErrors: [], failedRequests: [],
    untested: ['Real account login', 'Cross-device multiplayer', 'STUN negotiation'],
    weaponFixture: 'Only the pickup type and its spawn position on the tank are fixed. The game handles pickup collision, equips the weapon and creates the projectile after a native key press.'
};
function save() {
    fs.writeFileSync(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
}
function safeUrl(address) {
    const u = URL.canParse(address) ? new URL(address) : null;
    if (!u) return '[unknown source]';
    if (!['https:', 'wss:', 'http:', 'ws:'].includes(u.protocol)) return u.protocol;
    const pathname = u.origin === site.origin ? u.pathname : u.pathname.replace(/[a-z0-9_=.%-]{24,}/gi, '[redacted]');
    return u.origin + pathname; // Exclude all query values, credentials, headers, fragments and bodies.
}
function safeMessage(message) {
    return message.replace(/(?:https?|wss?):\/\/[^\s)]+/g, value => {
        try { return safeUrl(value); } catch { return '[URL]'; }
    }).replace(/Bearer\s+\S+/gi, '[redacted]').replace(/[a-z0-9_=-]{32,}/gi, '[redacted]').slice(0, 500);
}
const missingPath = '/missing-preview-acceptance-image.png';
function watch(page, mode, result) {
    const audit = auditNetwork(page, site.href, network => { result.network = network; });
    const byRequest = new WeakMap();
    page.context().on('request', request => {
        if (!/^(https?|wss?):/.test(request.url())) return;
        const row = { mode, method: request.method(), url: safeUrl(request.url()), type: request.resourceType() };
        report.requests.push(row);
        byRequest.set(request, row);
        if (request.url() === googlePlayLoader) report.googlePlayLoaderRequested = true;
    });
    page.context().on('response', response => {
        const row = byRequest.get(response.request());
        if (row) row.status = response.status();
        if (response.url() === api) report.turnstile = { status: response.status() };
    });
    page.context().on('requestfailed', request => {
        report.failedRequests.push({ mode, url: safeUrl(request.url()), error: safeMessage(request.failure()?.errorText || 'unknown') });
    });
    page.on('websocket', socket => report.sockets.push({ mode, url: safeUrl(socket.url()) }));
    page.on('console', message => {
        if (message.type() === 'error') report.consoleErrors.push({ mode, text: safeMessage(message.text()),
            source: message.location().url && safeUrl(message.location().url) });
    });
    page.on('pageerror', error => report.pageErrors.push({ mode, message: safeMessage(error.message) }));
    return audit;
}
async function screenshot(page, filename) {
    await page.screenshot({ path: path.join(directory, filename + '.png'), timeout: 12000 });
}

async function checkAssets(page) {
    const files = gameFiles();
    report.assets = await page.evaluate(async ({ files, missingPath }) => {
        async function fetchFile(name) {
            const res = await fetch('/' + name, { cache: 'no-store' });
            const bytes = await res.arrayBuffer();
            const hash = await crypto.subtle.digest('SHA-256', bytes);
            return { path: name, status: res.status, finalHost: new URL(res.url).host,
                mime: (res.headers.get('Content-Type') || '').split(';')[0], bytes: bytes.byteLength,
                sha256: Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('') };
        }
        const result = [];
        for (let i = 0; i < files.length; i += 8) result.push(...await Promise.all(files.slice(i, i + 8).map(fetchFile)));
        const missing = await fetch(missingPath, { cache: 'no-store' });
        return { files: result, missing: missing.status };
    }, { files, missingPath });
    const assets = report.assets;
    const problems = [];
    if (assets.missing !== 404) problems.push('Missing asset returned ' + assets.missing);
    for (const row of assets.files) {
        row.sourceSha256 = sha256(fs.readFileSync(row.path));
        const type = contentTypes[path.extname(row.path).slice(1)];
        if (row.status !== 200 || row.finalHost !== site.host || !type?.test(row.mime) || row.sha256 !== row.sourceSha256) {
            problems.push(row.path);
        }
    }
    console.log('Compared', assets.files.length, 'asset hashes and MIME types');
    assert.deepEqual(problems, [], 'See individual statuses, MIME types and hashes in report.json');
}

// Dispatch keyboard events through Chromium, including the original numeric keypad virtual keys.
// No game state is mutated by the movement and ordinary projectile probes.
async function key(session, code, down) {
    const keypad = code >= 96 && code <= 105;
    const special = { 17: 'Control', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown', 46: 'Delete' };
    const key = keypad ? String(code - 96) : special[code] || String.fromCharCode(code).toLowerCase();
    const physical = keypad ? 'Numpad' + key : special[code] || 'Key' + key.toUpperCase();
    await session.send('Input.dispatchKeyEvent', { type: down ? 'rawKeyDown' : 'keyUp', key, code: physical,
        windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, location: keypad ? 3 : 0, isKeypad: keypad });
}
async function checkControls(page, count, result) {
    const keys = await page.evaluate(count => Array.from({ length: count }, (_, i) => {
        const binding = name => window.cr_getC2Runtime().all_global_vars.find(v => v.name === `P${i + 1}${name}_`).getValue();
        return { up: binding('Up'), down: binding('Down'), right: binding('Right'), fire: binding('Fire') };
    }), count);
    const session = await page.context().newCDPSession(page);
    try {
        await page.evaluate(count => {
            const rt = window.cr_getC2Runtime();
            const tanks = [0, 9, 10, 11].slice(0, count);
            const initial = tanks.map(type => {
                const t = rt.types_by_index[type].instances[0];
                return { uid: t.uid, x: t.x, y: t.y, angle: t.angle };
            });
            const bullets = rt.types_by_index[49];
            const seen = new Set(bullets.instances.map(b => b.uid));
            const observed = window.controlObservations = initial.map(t => ({ start: t, displacement: 0, turn: 0, projectile: null }));
            window.observingFire = false;
            const sample = () => {
                initial.forEach((start, i) => {
                    const t = rt.getObjectByUID(start.uid);
                    if (!t) return;
                    const delta = t.angle - start.angle;
                    observed[i].displacement = Math.max(observed[i].displacement, Math.hypot(t.x - start.x, t.y - start.y));
                    observed[i].turn = Math.max(observed[i].turn, Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))));
                });
                for (const b of bullets.instances) {
                    if (seen.has(b.uid)) continue;
                    seen.add(b.uid);
                    // The original default bullet stores its shooter's player number in instance variable 1.
                    const owner = b.instance_vars[1];
                    if (window.observingFire && observed[owner - 1] && !observed[owner - 1].projectile) {
                        observed[owner - 1].projectile = { uid: b.uid, owner, x: b.x, y: b.y };
                    }
                }
                requestAnimationFrame(sample);
            };
            requestAnimationFrame(sample);
        }, count);
        for (let attempt = 0; attempt < 10; attempt++) {
            const codes = keys.flatMap(k => [attempt % 2 ? k.down : k.up, k.right]);
            for (const code of codes) await key(session, code, true);
            await page.waitForTimeout(360);
            for (const code of codes) await key(session, code, false);
            if (await page.evaluate(() => window.controlObservations.every(o => o.displacement > 1 && o.turn > 0.01))) break;
        }
        result.players = await page.evaluate(() => window.controlObservations);
        assert.ok(result.players.every(o => o.displacement > 1 && o.turn > 0.01), 'Every participating tank must move and turn');
        await page.evaluate(() => { window.observingFire = true; });
        for (let attempt = 0; attempt < 14; attempt++) {
            const players = await page.evaluate(() => window.controlObservations.map(o => Boolean(o.projectile)));
            if (players.every(Boolean)) break;
            const codes = keys.filter((_, i) => !players[i]).map(k => k.fire);
            for (const code of codes) await key(session, code, true);
            await page.waitForTimeout(105);
            for (const code of codes) await key(session, code, false);
            await page.waitForTimeout(180);
        }
        result.players = await page.evaluate(() => window.controlObservations);
        result.bindings = keys;
        assert.ok(result.players.every(o => o.projectile), 'Every participating tank must create a fresh owned bullet');
    } finally {
        await session.detach();
    }
}

function failure(label, error) {
    const message = safeMessage(error.message);
    report.failures.push({ label, message });
    console.error(label, message);
}
async function inColdContext(browser, label, work) {
    const result = { label, coldContext: true };
    report.checks.push(result);
    const context = await browser.newContext({ viewport: { width: 965, height: 644 }, hasTouch: true });
    const page = await context.newPage();
    const audit = watch(page, label, result);
    try {
        await work(page, result);
        result.passed = true;
    } catch (error) {
        result.error = safeMessage(error.message);
        failure(label, error);
        await screenshot(page, label + '-failure').catch(() => {});
    } finally {
        try { audit(); } catch (error) { failure(label + ' external requests', error); }
        await context.close();
        save();
    }
}
async function playMatch(page, result, count, item) {
    report.modes.push(result);
    await enterLocalMode(page, count, site.href, {
        onMenu: () => {
            result.finalHost = new URL(page.url()).host;
            assert.equal(result.finalHost, site.host);
        },
        onReady: async bindings => {
            result.readyKeys = bindings;
            await screenshot(page, result.label + '-controls');
        }
    });
    assert.equal(result.readyKeys?.length, count, 'Each player must ready on the control screen');
    assert.equal(new URL(page.url()).host, site.host);
    result.map = await page.evaluate(() => {
        const map = window.cr_getC2Runtime().types_by_index[44].instances[0];
        let occupied = 0;
        for (let y = 0; y < map.mapheight; y++) {
            for (let x = 0; x < map.mapwidth; x++) if (map.getTileAt(x, y) !== -1) occupied++;
        }
        return { width: map.mapwidth, height: map.mapheight, occupied };
    });
    assert.ok(result.map.occupied > 0, 'Expected original populated maze tilemap');
    if (item) {
        report.weapons.push(await usePowerUp(page, item, name => screenshot(page, 'equipped-' + name)));
        await screenshot(page, 'fired-' + item.name);
    } else {
        await checkControls(page, count, result);
        await screenshot(page, result.label + '-match');
    }
    console.log(result.label, JSON.stringify(result));
}
async function suite(browser) {
    // Verify identity first. Keep test observations from an unexpected release out of this commit's evidence.
    await inColdContext(browser, 'version', async (page, result) => {
        const version = await page.goto(new URL('/version.json', site).href);
        result.finalHost = new URL(page.url()).host;
        result.status = version.status();
        assert.equal(result.finalHost, site.host);
        assert.equal(result.status, 200);
        report.liveCommit = (await version.json()).commit;
        assert.equal(report.liveCommit, sha, 'Wrong live commit');
        report.versionVerified = true;
    });
    await inColdContext(browser, 'static-assets', async (page, result) => {
        await page.goto(new URL('/null.html', site).href);
        result.finalHost = new URL(page.url()).host;
        assert.equal(result.finalHost, site.host);
        await checkAssets(page);
    });
    if (!report.versionVerified) return;
    await inColdContext(browser, 'menu-and-services', async (page, result) => {
        await page.goto(site.href, { waitUntil: 'domcontentloaded' });
        result.finalHost = new URL(page.url()).host;
        assert.equal(result.finalHost, site.host);
        await page.waitForFunction(() => window.cr_getC2Runtime?.()?.running_layout?.name === 'Menu', undefined, { timeout: 60000 });
        await screenshot(page, 'menu');
        await Promise.all([
            (async () => {
                report.googleReporting = await checkMenu(page);
                assert.ok(report.googlePlayLoaderRequested, 'Expected the Google Play loader request');
            })().catch(error => failure('Menu and Google reporting', error)),
            (async () => {
                await page.waitForFunction(() => typeof window.turnstile?.render === 'function', undefined, { timeout: 30000 });
                assert.ok(report.turnstile?.status >= 200 && report.turnstile.status < 400, 'Expected the official Turnstile SDK response');
                report.turnstile.sdkLoaded = true;
            })().catch(error => failure('Turnstile SDK', error))
        ]);
    });
    for (const count of [1, 2, 3, 4]) {
        await inColdContext(browser, count + 'p', (page, result) => playMatch(page, result, count));
    }
    // Each weapon gets an undisturbed match, including a fresh visit to the real two-player menu.
    for (const item of [
        { name: 'Mines', frame: 5, tankType: 0, key: 'm', projectile: 48 },
        { name: 'HomingMissile', frame: 3, tankType: 9, key: 'q', projectile: 54 }
    ]) {
        await inColdContext(browser, item.name, (page, result) => playMatch(page, result, 2, item));
    }
}
async function run() {
    assert.equal(process.env.GITHUB_ACTIONS, 'true', 'This runner is for GitHub Actions');
    checkProductionFiles();
    const account = process.env.CLOUDFLARE_ACCOUNT_ID;
    assert.match(account || '', /^[0-9a-f]{32}$/i, 'Missing Cloudflare account ID');
    assert.ok(process.env.CLOUDFLARE_BROWSER_API_TOKEN, 'Missing Cloudflare browser token');
    const endpoint = `wss://api.cloudflare.com/client/v4/accounts/${account}/browser-run/devtools/browser`;
    const browser = await chromium.connectOverCDP(endpoint, {
        headers: { Authorization: 'Bearer ' + process.env.CLOUDFLARE_BROWSER_API_TOKEN }, timeout: 60000
    });
    try {
        await suite(browser);
        const failedResources = report.requests.filter(row => row.url.startsWith(site.origin + '/') && row.status >= 400
            && row.url !== site.origin + missingPath);
        assert.deepEqual(failedResources, []);
        const orientation = new Set(['A call to screen.orientation.lock() or screen.orientation.unlock() canceled this call.',
            'screen.orientation.lock() is not available on this device.']);
        assert.deepEqual(report.pageErrors.filter(row => !orientation.has(row.message)), []);
        assert.deepEqual(report.failedRequests.filter(row => row.url.startsWith(site.origin + '/') && !row.error.includes('ERR_ABORTED')), []);
        assert.equal(report.failures.length, 0, 'See all failed checks in report.json');
        assert.equal(report.versionVerified, true);
        report.passed = true;
    } finally { await browser.close(); }
}
run().catch(error => {
    report.error = safeMessage(error.message);
    console.error(report.error);
    process.exitCode = 1;
}).finally(() => { report.finished = new Date().toISOString(); save(); });
