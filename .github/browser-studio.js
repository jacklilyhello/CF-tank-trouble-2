const { exerciseWeapon } = require('./weapon-trial.cjs');
const { featureTrial } = require('./menu-trial.cjs');
const { playForSoloPoint } = require('./solo-driver.cjs');
const { fullscreenFallback } = require('./fullscreen-fallback.cjs');

function validateConfiguration(target, commit, scene) {
    const host = new URL(target).host;
    const approved = /^[a-z0-9-]+-tank-trouble-2-game\.lilyya\.workers\.dev$/.test(host);
    if (!approved || target !== 'https://' + host + '/') throw Error('Use the root HTTPS URL of an authorized game host');
    if (!/^[a-f0-9]{40}$/.test(commit) || /^0{40}$/.test(commit)) throw Error('Expected the full PR or production reference commit SHA');
    if (!/^(services|[1-4]p|mine|missile|regression|missile-3|controls|menu|fullscreen-fallback|keys|visitors|real)$/.test(scene)) throw Error('Invalid scene');
}

async function runStudioScene(page, TARGET, COMMIT, SCENE, SCREENSHOTS, exerciseWeapon, featureTrial, browser, environment, fullscreenFallback) {
    const url = new URL(TARGET);
    const host = url.host;
    const out = { scene: SCENE, target: TARGET, expected: COMMIT, started: new Date().toISOString(), passed: false,
        http: [], websockets: [], forbidden: [], consoleErrors: [], pageErrors: [], failed: [], screenshots: [],
        environment: environment || 'Cloudflare Browser Run Chromium' };
    const check = (ok, why) => { if (!ok) throw Error(why); };
    const clean = value => String(value).replace(/(?:https?|wss?):\/\/[^\s)]+/g, s => {
        try { return address(s)?.path || '[URL]'; } catch { return '[URL]'; }
    }).replace(/[a-z0-9_.=-]{32,}/gi, '[redacted]').slice(0, 240);
    const context = page.context();
    page.setDefaultTimeout(12000);
    const byRequest = new Map();
    const allowedHosts = ['challenges.cloudflare.com', 'apis.google.com', 'accounts.google.com', 'www.googleapis.com', 'content.googleapis.com', 'games.googleapis.com', 'fiery-heat-3296.firebaseio.com', 'auth.firebase.com', 'multiplayer.scirra.com'];
    function address(raw) {
        const u = new URL(raw);
        if (!/^(http|ws)s?:$/.test(u.protocol)) return;
        if (u.host === host) return { u, path: u.origin + u.pathname };
        // Keep the official loader and telemetry routes identifiable. Other third-party
        // segments can hold short challenge IDs, account IDs or Firebase data keys.
        const publicRoutes = /^\/(?:js\/client\.js|turnstile\/v0\/api\.js|\.lp|\.ws|gen_204|js_error|collect|g\/collect|j\/collect)\/?$/;
        const telemetry = u.pathname.match(/\/(gen_204|js_error|Traffic|Hosts|Referrers)(?:\/|$)/i);
        let pathname = '/[redacted]';
        if (u.pathname === '/' || publicRoutes.test(u.pathname)) pathname = u.pathname;
        else if (telemetry) pathname = '/' + telemetry[1] + '/[redacted]';
        return { u, path: u.origin + pathname };
    }
    function inspect(a) {
        if (a.u.host === host) return;
        if (!allowedHosts.includes(a.u.host) && !/^s-[a-z0-9-]+\.firebaseio\.com$/.test(a.u.host) ||
            /google-analytics\.com|googletagmanager\.com|googlesyndication\.com|doubleclick\.net|api\.ipify\.org|freegeoip\.net|gamemonetize\.com|t\.poki\.io|csi\.gstatic\.com/i.test(a.u.hostname) ||
            /\/(?:gen_204|js_error|Traffic|Hosts|Referrers)(?:\/|$)/i.test(a.u.pathname)) out.forbidden.push(a.path);
    }
    function firebase(data) {
        if (typeof data === 'string' && (/\/(?:Traffic|Hosts|Referrers)(?:\/|["?])/i.test(data) || /"a"\s*:\s*"s"[,}]/.test(data))) {
            out.forbidden.push('Firebase statistics message');
        }
    }
    page.on('request', r => {
        const a = address(r.url()); if (!a) return;
        inspect(a);
        const row = { method: r.method(), path: a.path, type: r.resourceType() };
        out.http.push(row); byRequest.set(r, row);
        if (r.url() === 'https://apis.google.com/js/client.js?onload=googlePlayLoadCallback') out.googleLoader = true;
        if (a.u.host.endsWith('.firebaseio.com')) {
            firebase(r.postData());
            for (const [k, v] of a.u.searchParams) if (/^d\d+$/.test(k)) {
                try { firebase(atob(v.replace(/-/g, '+').replace(/_/g, '/').replace(/\./g, '='))); } catch { out.forbidden.push('unreadable Firebase long-poll payload'); }
            }
        }
    });
    page.on('response', r => {
        const row = byRequest.get(r.request()); if (row) row.status = r.status();
        if (r.url().split('?')[0] === 'https://challenges.cloudflare.com/turnstile/v0/api.js') out.turnstileHTTP = r.status();
    });
    page.on('requestfailed', r => { const a = address(r.url()); if (a) out.failed.push({ path: a.path, reason: clean(r.failure()?.errorText) }); });
    page.on('websocket', ws => {
        const a = address(ws.url()); if (!a) return;
        out.websockets.push(a.path); inspect(a);
        if (a.u.host.endsWith('.firebaseio.com')) ws.on('framesent', f => firebase(typeof f.payload === 'string' ? f.payload : new TextDecoder().decode(f.payload)));
    });
    page.on('console', m => { if (m.type() === 'error') out.consoleErrors.push(clean(m.text())); });
    page.on('pageerror', e => out.pageErrors.push(clean(e.message)));
    async function snap(label) {
        if (!SCREENSHOTS || !out.version || out.version.commit !== COMMIT ||
            new URL(page.url()).origin !== url.origin) return;
        if (label === 'normal-menu') {
            await page.waitForFunction(() => {
                const layout = window.cr_getC2Runtime().running_layout;
                return layout.name === 'Menu' && !layout.layers.find(layer => layer.name === 'Loading').visible;
            }, undefined, { timeout: 15000 });
            await page.evaluate(async () => {
                const loaded = await document.fonts.load('700 16px "Noto Sans SC Game UI"', '帮助与设置');
                if (!loaded.length || loaded.some(font => font.status !== 'loaded')) throw Error('Chinese menu font failed to load');
                const home = document.getElementById('game-home');
                const title = await document.fonts.load('20px "Noto Sans Math Game Title"', home.textContent);
                if (!title.length || title.some(font => font.status !== 'loaded') ||
                    home.textContent !== '𝙏𝘼𝙉𝙆 𝙏𝙍𝙊𝙐𝘽𝙇𝙀 𝟮' || getComputedStyle(home).color !== 'rgb(0, 0, 0)')
                    throw Error('Game title lettering failed to render');
            });
        }
        const bytes = await page.screenshot({ type: 'jpeg', quality: 65, timeout: 5000 });
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        out.screenshots.push({ label, mime: 'image/jpeg', base64: btoa(binary) });
    }
    async function layout(name, timeout) {
        await page.waitForFunction(label => window.cr_getC2Runtime?.()?.running_layout?.name === label, name, { timeout });
    }
    const cdp = await context.newCDPSession(page);
    async function key(code, down) {
        const keypad = code >= 96 && code <= 105;
        const named = { 17: 'Control', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown', 46: 'Delete' };
        const k = keypad ? String(code - 96) : named[code] || String.fromCharCode(code).toLowerCase();
        const physical = keypad ? 'Numpad' + k : code >= 48 && code <= 57 ? 'Digit' + k
            : (code === 17 ? 'ControlLeft' : named[code] || 'Key' + k.toUpperCase());
        await cdp.send('Input.dispatchKeyEvent', { type: down ? 'rawKeyDown' : 'keyUp', key: k, code: physical,
            windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, location: keypad ? 3 : 0, isKeypad: keypad });
    }
    async function press(codes, duration) {
        await Promise.all(codes.map(code => key(code, true)));
        await page.waitForTimeout(duration);
        await Promise.all(codes.map(code => key(code, false)));
    }
    async function selectMode(count) {
        const match = count + ' Player';
        const point = await page.evaluate(label => {
            const rt = window.cr_getC2Runtime();
            const b = rt.types_by_index.flatMap(t => t.instances).find(i => i.text === label && i.layer?.name === 'Main');
            b.update_bbox();
            const x = (b.bbox.left + b.bbox.right) / 2, y = (b.bbox.top + b.bbox.bottom) / 2;
            const box = rt.canvas.getBoundingClientRect();
            return [box.left + b.layer.layerToCanvas(x, y, true) / rt.devicePixelRatio, box.top + b.layer.layerToCanvas(x, y, false) / rt.devicePixelRatio];
        }, match);
        for (let attempt = 0; attempt < 6; attempt++) {
            if (['menu','ordinary','real'].includes(SCENE)) await page.mouse.click(...point);
            else await page.touchscreen.tap(...point);
            try {
                await page.waitForFunction(() => document.querySelector('#game-panel').dataset.view === 'verify' ||
                    window.cr_getC2Runtime().running_layout.name.endsWith(' Control'), undefined, {timeout:900});
                return;
            } catch (error) {
                if (attempt === 5) throw error;
            }
        }
    }
    async function enter(count, onReady, stopAtReady = false) {
        const match = count + ' Player';
        const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/matches' && r.request().method() === 'POST', { timeout: 45000 });
        const [verified] = await Promise.all([response, selectMode(count)]);
        check(verified.ok(), 'Match verification failed (HTTP ' + verified.status() + ')');
        await layout(match + ' Control', 12000);
        out.bindings = await page.evaluate(n => Array.from({ length: n }, (_, i) => {
            const val = k => window.cr_getC2Runtime().all_global_vars.find(v => v.name === `P${i+1}${k}_`).getValue();
            return { fire: val('Fire'), up: val('Up'), down: val('Down'), left: val('Left'), right: val('Right') };
        }), count);
        if (onReady) await onReady();
        if (stopAtReady) return;
        // Explicitly observe the four-player default order before sending normal ready keys.
        if (count === 4 && !onReady) check(out.bindings[2].fire === 96 && out.bindings[3].fire === 89, 'Unexpected P3/P4 default ready key');
        for (const p of out.bindings) await press([p.fire], 90);
        await layout(match, 12000);
        await page.waitForFunction(() => window.cr_getC2Runtime().types_by_index[0].instances.length > 0);
        out.layout = match;
        out.map = await page.evaluate(() => {
            const map = window.cr_getC2Runtime().types_by_index[44].instances[0];
            let populated = 0;
            for (let y = 0; y < map.mapheight; y++) for (let x = 0; x < map.mapwidth; x++) if (map.getTileAt(x, y) !== -1) populated++;
            return { width: map.mapwidth, height: map.mapheight, populated };
        });
        check(out.map.populated > 0, 'No occupied maze tiles');
    }
    async function watchBullets(fireKeys) {
        await page.evaluate(fireKeys => {
            const rt = window.cr_getC2Runtime(), type = rt.types_by_index[49];
            const minimumUid = fireKeys.map(() => null);
            const shots = window.studioShots = fireKeys.map(() => null);
            function keydown(event) {
                const index = fireKeys.indexOf(event.keyCode);
                if (event.isTrusted && index >= 0 && minimumUid[index] === null) minimumUid[index] = rt.next_uid;
            }
            function observe(instance, source) {
                if (instance.type !== type) return;
                const owner = instance.instance_vars[1];
                const index = owner - 1;
                if (minimumUid[index] == null || instance.uid < minimumUid[index] || shots[index]) return;
                shots[index] = { uid: instance.uid, owner, x: instance.x, y: instance.y, source };
            }
            // The original runtime calls tick2 after the event sheet. The destruction
            // callback can still read an instance born and removed within a single tick.
            const listener = { tick2() {
                for (const instance of type.instances) observe(instance, 'tick2');
                for (const instance of rt.createRow) observe(instance, 'tick2-pending');
            } };
            const onDestroy = instance => observe(instance, 'destroy');
            window.addEventListener('keydown', keydown, true);
            rt.tick2Me(listener);
            rt.addDestroyCallback(onDestroy);
            window.studioStopWatch = () => {
                window.removeEventListener('keydown', keydown, true);
                rt.untick2Me(listener);
                rt.removeDestroyCallback(onDestroy);
            };
        }, fireKeys);
    }
    async function drive(count) {
        await page.evaluate(n => {
            const rt = window.cr_getC2Runtime();
            const observed = window.studioPlayers = [0, 9, 10, 11].slice(0, n).map(type => {
                const t = rt.types_by_index[type].instances[0];
                return { uid: t.uid, x: t.x, y: t.y, angle: t.angle, moved: 0, turned: 0, bullet: null };
            });
            function frame() {
                for (const player of observed) {
                    const t = rt.getObjectByUID(player.uid); if (!t) continue;
                    player.moved = Math.max(player.moved, Math.hypot(t.x - player.x, t.y - player.y));
                    const delta = t.angle - player.angle;
                    player.turned = Math.max(player.turned, Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))));
                }
                requestAnimationFrame(frame);
            }
            requestAnimationFrame(frame);
        }, count);
        for (let i = 0; i < 12; i++) {
            await press(out.bindings.flatMap(p => [i % 2 ? p.down : p.up, p.right]), 370);
            out.players = await page.evaluate(() => window.studioPlayers);
            if (out.players.every(p => p.moved > 1 && p.turned > .01)) break;
        }
        check(out.players.every(p => p.moved > 1 && p.turned > .01), 'Movement or steering missing');
        await watchBullets(out.bindings.map(p => p.fire));
        // Send native fire presses together while every player still has a live tank.
        // The observer retains a shot even if it rebounds and vanishes before keyUp.
        const deadline = Date.now() + 15000;
        do {
            await press(out.bindings.filter((p, j) => !out.players[j].bullet).map(p => p.fire), 90);
            out.players = await page.evaluate(() => window.studioPlayers.map((p, i) => ({ ...p, bullet: window.studioShots[i] })));
            if (out.players.every(p => p.bullet)) break;
            await page.waitForTimeout(150);
        } while (Date.now() < deadline);
        check(out.players.every(p => p.bullet), 'Fresh owner-attributed bullet missing');
    }
    async function special(mine) {
        const item = mine ? { tankType: 0, frame: 5, name: 'Mines', projectile: 48, key: 'm' }
            : { tankType: 9, frame: 3, name: 'HomingMissile', projectile: 54, key: 'q' };
        const result = await exerciseWeapon(page, item, () => snap('equipped'), trace => { out.weaponTrial = trace; });
        out.weapon = { ...item, equipped: result.equipped, pickup: result.pickupId, projectile: result.projectileUid,
            observation: result.trace.shot.source, owner: result.trace.shot.owner,
            pickupMethod: 'Original maze pickup reached with movement keys, followed by one native fire key' };
    }
    try {
        const ordinary = ['ordinary','real'].includes(SCENE);
        const verification = ordinary ? '' : '?verification=test';
        const res = await page.goto(TARGET + verification, { waitUntil: 'domcontentloaded', timeout: 20000 });
        out.finalHost = new URL(page.url()).host; out.status = res.status();
        check(out.finalHost === host && out.status === 200, 'Wrong game host or HTTP status');
        out.version = await page.evaluate(async () => {
            const r = await fetch('/version.json', { cache: 'no-store', redirect: 'error' });
            return { status: r.status, commit: (await r.json()).commit };
        });
        check(out.version.status === 200 && out.version.commit === COMMIT, 'Version mismatch');
        await layout('Menu', 25000);
        const gate = await page.evaluate(async () => {
            const response = await fetch('/api/config' + location.search, {cache:'no-store', redirect:'error'});
            if (!response.ok) throw Error('Match configuration HTTP ' + response.status);
            const {test,verificationRequired,sitekey} = await response.json();
            return {test,verificationRequired,hasSitekey:Boolean(sitekey)};
        });
        check(gate.test === !ordinary && typeof gate.verificationRequired === 'boolean' &&
            gate.hasSitekey === gate.verificationRequired, 'Unexpected server verification configuration');
        check(!gate.test || gate.verificationRequired, 'Official test mode skipped verification');
        out.credentialType = !gate.verificationRequired ? 'server disabled Turnstile on ordinary preview' :
            gate.test ? 'official Turnstile test widget' : 'project Turnstile widget';
        if (SCENE === 'real' && gate.verificationRequired) {
            await enter(1);
        } else if (ordinary) {
            check(!gate.verificationRequired, 'Ordinary preview did not disable Turnstile');
            await featureTrial({page, out, scene:'ordinary', check, snap, layout, enter, target:TARGET});
        } else if (SCENE === 'fullscreen-fallback') {
            out.fullscreen = await fullscreenFallback({page, check, snap});
        } else if (['menu','keys','visitors'].includes(SCENE)) {
            await featureTrial({ browser, page, out, scene: SCENE, check, snap, layout, selectMode, enter, drive, press, target: TARGET });
        } else if (SCENE === 'services') {
            out.title = await page.title(); out.author = await page.locator('meta[name="author"]').getAttribute('content');
            check(out.title === 'Tank Trouble 2 - Play Online' && out.author === '𝒍𝒊𝒍𝒚', 'Menu identity mismatch');
            const keys = ['csi/rate','gen204logger/rate','report/rate','debug/reportExceptionRate','signInDeprecation/rate'];
            await page.waitForFunction(() => window.gapi?.config?.get && window.turnstile?.render, undefined, {timeout: 20000}).catch(() => {});
            out.services = await page.evaluate(keys => ({ rates: Object.fromEntries(keys.map(k => [k, window.gapi?.config?.get?.(k) ?? null])),
                turnstile: typeof window.turnstile?.render, firebase: typeof window.Firebase?.prototype?.on,
                multiplayer: typeof window.C2Multiplayer, googlePlay: typeof window.googlePlayLoadCallback, analytics: typeof window.ga }), keys);
            check(out.googleLoader && Object.values(out.services.rates).every(x => x === 0), 'Google loader or effective rates missing');
            check(out.services.turnstile === 'function' && out.turnstileHTTP >= 200 && out.turnstileHTTP < 400, 'Turnstile did not load');
            check(out.services.firebase === 'function' && out.services.multiplayer === 'function' && out.services.googlePlay === 'function' && out.services.analytics === 'undefined', 'Service compatibility mismatch');
        } else {
            const count = SCENE.endsWith('p') ? Number(SCENE[0]) : 2;
            await enter(count);
            if (SCENE.endsWith('p')) await drive(count); else await special(SCENE === 'mine');
        }
        check(!out.forbidden.length, 'Unexpected statistics or external request');
        check(!out.http.some(r => r.path.startsWith(TARGET) && !r.path.startsWith(TARGET + 'api/') && r.status >= 400), 'Failed same-origin resource');
        check(!out.failed.some(r => r.path.startsWith(TARGET) && !r.reason.includes('ERR_ABORTED')), 'Failed same-origin load');
        check(!out.pageErrors.some(s => !s.includes('screen.orientation.lock()')), 'Unexpected page exception');
        out.passed = true;
    } catch (e) { out.error = clean(e.message); }
    try { await snap(out.passed ? SCENE : 'failure'); } catch (e) { out.passed = false; out.screenshotError = clean(e.message); }
    out.externalHosts = [...new Set(out.http.map(r => new URL(r.path).host).filter(x => x !== host))].sort();
    out.finished = new Date().toISOString();
    await page.evaluate(() => window.studioStopWatch?.()).catch(() => {});
    return out;
}

// This orchestrator is also embedded in the Studio expression. Everything it uses is
// supplied explicitly, so the resulting script needs only the remote Playwright API.
async function runProgram({ browser }, config, sceneRunner, weaponTrial, featureTrial, fullscreenFallback) {
    const missiles = ['missile', 'missile', 'missile'];
    const controls = ['mine', '1p', '2p', '3p', '4p'];
    const suites = { 'missile-3': missiles, controls, menu:['menu','ordinary'], regression: [...missiles, ...controls] };
    const suite = suites[config.scene];
    const scenes = suite || [config.scene];
    const trials = [];
    for (const scene of scenes) {
        const started = new Date().toISOString();
        let context, result;
        try {
            context = await browser.newContext({ viewport: { width: 965, height: 644 }, hasTouch: true });
            const page = await context.newPage();
            result = await sceneRunner(page, config.target, config.commit, scene, config.screenshots, weaponTrial, featureTrial, browser, config.environment, fullscreenFallback);
        } catch (e) {
            result = { scene, started, finished: new Date().toISOString(), passed: false, error: 'Scene setup or execution failed: ' + e.name };
        } finally {
            if (context) {
                try { await context.close(); }
                catch (e) { result.passed = false; result.closeError = e.name; }
            }
        }
        result.trial = trials.length + 1;
        result.coldContext = true;
        trials.push(result);
    }
    if (!suite) return trials[0];
    return { scene: config.scene, target: config.target, expected: config.commit, passed: trials.every(r => r.passed), trials };
}

function renderStudio(target, commit, scene, screenshots = !['regression', 'missile-3', 'controls'].includes(scene)) {
    validateConfiguration(target, commit, scene);
    const config = JSON.stringify({ target, commit, scene, screenshots });
    return [
        'async (args) => {',
        exerciseWeapon.toString(),
        playForSoloPoint.toString(),
        featureTrial.toString(),
        fullscreenFallback.toString(),
        runStudioScene.toString(),
        runProgram.toString(),
        'return await runProgram(args, ' + config + ', runStudioScene, exerciseWeapon, featureTrial, fullscreenFallback);',
        '}'
    ].join('\n');
}

module.exports = { runProgram, runStudioScene, renderStudio };
if (require.main === module) {
    try {
        const [target, commit, scene, flag, ...extra] = process.argv.slice(2);
        if (!target || !commit || !scene || extra.length || (flag && !['--screenshots', '--no-screenshots'].includes(flag))) {
            throw Error('Usage: node .github/browser-studio.js <HTTPS-root-URL> <full-SHA> <services|1p|2p|3p|4p|mine|missile|regression|missile-3|controls|menu|fullscreen-fallback|keys|visitors|real> [--screenshots|--no-screenshots]');
        }
        const screenshots = flag ? flag === '--screenshots' : undefined;
        process.stdout.write(renderStudio(target, commit, scene, screenshots) + '\n');
    } catch (e) { console.error(e.message); process.exitCode = 1; }
}
