async ({ page, browser }) => {
    const TARGET = 'https://migrate-cloudflare-game-tank-trouble-2-game.lilyya.workers.dev/';
    const COMMIT = '0000000000000000000000000000000000000000'; // Replace with the PR head before submitting to Studio.
    const SCENE = 'services'; // services, 1p, 2p, 3p, 4p, mine, missile
    const SCREENSHOTS = true; // Set false for a smaller JSON response without JPEG data.
    const url = new URL(TARGET);
    const host = url.host;
    const approved = host === 'tank-trouble-2-game.lilyya.workers.dev' || host === 'game6.lily.lat' ||
        /^[a-z0-9-]+-tank-trouble-2-game\.lilyya\.workers\.dev$/.test(host);
    if (!approved || TARGET !== 'https://' + host + '/') throw Error('Use the root HTTPS URL of an authorized game host');
    if (!/^[a-f0-9]{40}$/.test(COMMIT) || /^0{40}$/.test(COMMIT)) throw Error('Replace the zero placeholder with the expected full commit SHA');
    if (!/^(services|[1-4]p|mine|missile)$/.test(SCENE)) throw Error('Invalid scene');
    const out = { scene: SCENE, target: TARGET, expected: COMMIT, started: new Date().toISOString(), passed: false,
        http: [], websockets: [], forbidden: [], consoleErrors: [], pageErrors: [], failed: [], screenshots: [],
        untested: ['real account login', 'cross-device multiplayer', 'STUN negotiation'] };
    const check = (ok, why) => { if (!ok) throw Error(why); };
    const clean = value => String(value).replace(/(?:https?|wss?):\/\/[^\s)]+/g, s => {
        try { return address(s)?.path || '[URL]'; } catch { return '[URL]'; }
    }).replace(/[a-z0-9_.=-]{32,}/gi, '[redacted]').slice(0, 240);
    const context = await browser.newContext({ viewport: { width: 965, height: 644 }, hasTouch: true });
    page = await context.newPage(); // A new cookie jar, storage and browser cache for every scene.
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
    context.on('request', r => {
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
    context.on('response', r => {
        const row = byRequest.get(r.request()); if (row) row.status = r.status();
        if (r.url() === 'https://challenges.cloudflare.com/turnstile/v0/api.js') out.turnstileHTTP = r.status();
    });
    context.on('requestfailed', r => { const a = address(r.url()); if (a) out.failed.push({ path: a.path, reason: clean(r.failure()?.errorText) }); });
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
        const physical = keypad ? 'Numpad' + k : (code === 17 ? 'ControlLeft' : named[code] || 'Key' + k.toUpperCase());
        await cdp.send('Input.dispatchKeyEvent', { type: down ? 'rawKeyDown' : 'keyUp', key: k, code: physical,
            windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, location: keypad ? 3 : 0, isKeypad: keypad });
    }
    async function press(codes, duration) {
        await Promise.all(codes.map(code => key(code, true)));
        await page.waitForTimeout(duration);
        await Promise.all(codes.map(code => key(code, false)));
    }
    async function enter(count) {
        const match = count + ' Player';
        const point = await page.evaluate(label => {
            const rt = window.cr_getC2Runtime();
            const b = rt.types_by_index.flatMap(t => t.instances).find(i => i.text === label && i.layer?.name === 'Main');
            b.update_bbox();
            const x = (b.bbox.left + b.bbox.right) / 2, y = (b.bbox.top + b.bbox.bottom) / 2;
            const box = rt.canvas.getBoundingClientRect();
            return [box.left + b.layer.layerToCanvas(x, y, true) / rt.devicePixelRatio, box.top + b.layer.layerToCanvas(x, y, false) / rt.devicePixelRatio];
        }, match);
        for (let i = 0; i < 8; i++) {
            await page.touchscreen.tap(...point);
            try { await layout(match + ' Control', 1200); break; } catch (e) { if (i === 7) throw e; }
        }
        out.bindings = await page.evaluate(n => Array.from({ length: n }, (_, i) => {
            const val = k => window.cr_getC2Runtime().all_global_vars.find(v => v.name === `P${i+1}${k}_`).getValue();
            return { fire: val('Fire'), up: val('Up'), down: val('Down'), right: val('Right') };
        }), count);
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
    async function watchProjectiles(typeIndex, fireKeys) {
        await page.evaluate(({ typeIndex, fireKeys }) => {
            const rt = window.cr_getC2Runtime(), type = rt.types_by_index[typeIndex];
            const minimumUid = fireKeys.map(() => null);
            const shots = window.studioShots = fireKeys.map(() => null);
            function keydown(event) {
                const index = fireKeys.indexOf(event.keyCode);
                if (event.isTrusted && index >= 0 && minimumUid[index] === null) minimumUid[index] = rt.next_uid;
            }
            function observe(instance, source) {
                if (instance.type !== type) return;
                // Default rounds carry their original player number. Each special-weapon
                // scene has one equipped tank and sends only that player's fire key.
                const owner = typeIndex === 49 ? instance.instance_vars[1] : null;
                const index = typeIndex === 49 ? owner - 1 : 0;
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
        }, { typeIndex, fireKeys });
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
        await watchProjectiles(49, out.bindings.map(p => p.fire));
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
        const item = mine ? { tank: 0, frame: 5, name: 'Mines', type: 48, key: 'm' } : { tank: 9, frame: 3, name: 'HomingMissile', type: 54, key: 'q' };
        const id = await page.evaluate(i => {
            const rt = window.cr_getC2Runtime(), t = rt.types_by_index[i.tank].instances[0];
            const pickup = rt.createInstance(rt.types_by_index[46], t.layer, t.x, t.y);
            pickup.type.plugin.acts.SetAnimFrame.call(pickup, i.frame); pickup.type.plugin.acts.StopAnim.call(pickup);
            return pickup.uid;
        }, item);
        out.weapon = { ...item, pickup: id, fixture: 'Only item type and item position on tank are fixed' };
        await page.waitForFunction(({ item, id }) => {
            const rt = window.cr_getC2Runtime();
            return !rt.getObjectByUID(id) && rt.types_by_index[item.tank].instances[0]?.cur_animation.name === item.name;
        }, { item, id });
        out.weapon.equipped = true;
        await snap('equipped');
        await watchProjectiles(item.type, [item.key.toUpperCase().charCodeAt(0)]);
        const deadline = Date.now() + 15000;
        do {
            await page.keyboard.press(item.key, { delay: 90 });
            const shot = await page.evaluate(() => window.studioShots[0]);
            if (shot) { out.weapon.projectile = shot.uid; out.weapon.observation = shot.source; break; }
            await page.waitForTimeout(180);
        } while (Date.now() < deadline);
        check(Number.isInteger(out.weapon.projectile), 'Fresh equipped weapon projectile missing');
    }
    try {
        const res = await page.goto(TARGET, { waitUntil: 'domcontentloaded', timeout: 20000 });
        out.finalHost = new URL(page.url()).host; out.status = res.status();
        check(out.finalHost === host && out.status === 200, 'Wrong game host or HTTP status');
        out.version = await page.evaluate(async () => {
            const r = await fetch('/version.json', { cache: 'no-store', redirect: 'error' });
            return { status: r.status, commit: (await r.json()).commit };
        });
        check(out.version.status === 200 && out.version.commit === COMMIT, 'Version mismatch');
        await layout('Menu', 25000);
        if (SCENE === 'services') {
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
        check(!out.http.some(r => r.path.startsWith(TARGET) && r.status >= 400), 'Failed same-origin resource');
        check(!out.failed.some(r => r.path.startsWith(TARGET) && !r.reason.includes('ERR_ABORTED')), 'Failed same-origin load');
        check(!out.pageErrors.some(s => !s.includes('screen.orientation.lock()')), 'Unexpected page exception');
        out.passed = true;
    } catch (e) { out.error = clean(e.message); }
    try { await snap(out.passed ? SCENE : 'failure'); } catch (e) { out.passed = false; out.screenshotError = clean(e.message); }
    out.externalHosts = [...new Set(out.http.map(r => new URL(r.path).host).filter(x => x !== host))].sort();
    out.finished = new Date().toISOString();
    await page.evaluate(() => window.studioStopWatch?.()).catch(() => {});
    await context.close();
    return out;
}
