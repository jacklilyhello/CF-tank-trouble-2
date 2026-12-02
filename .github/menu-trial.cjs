const { playForSoloPoint } = require('./solo-driver.cjs');

// This function and its keyboard driver are also embedded in the cloud Script Studio program.
async function featureTrial({browser, page, out, scene, check, snap, layout, selectMode, enter, drive, press, target}) {
    const panel = page.locator('#game-panel');
    const checkView = view => page.locator('#game-panel[data-view="' + view + '"]').waitFor({state:'visible'});
    const back = async () => {
        await page.locator('#game-back').click();
        await layout('Menu', 15000);
        await panel.waitFor({state:'hidden'});
    };
    async function popup(selector, expected) {
        const [opened] = await Promise.all([page.waitForEvent('popup'), page.locator(selector).click()]);
        try {
            await opened.waitForURL(url => url.origin + url.pathname.replace(/\/$/, '') === expected.replace(/\/$/, ''), {waitUntil:'commit'});
            check(await page.locator(selector).getAttribute('href') === expected, 'Wrong link destination');
        } finally { await opened.close(); }
    }
    async function board() {
        return await page.evaluate(async () => {
            const url = new URL('/api/leaderboard' + location.search, location.origin);
            for (;;) {
                const response = await fetch(url, {cache:'no-store'});
                if (!response.ok) throw Error('Leaderboard HTTP ' + response.status);
                const data = await response.json();
                if (!data.me || !data.nextCursor || data.entries.some(row => row.name === data.me)) return data;
                url.searchParams.set('cursor', data.nextCursor);
            }
        });
    }
    const branch = new URL(target).host;
    check(branch.endsWith('-tank-trouble-2-game.lilyya.workers.dev'), 'Expected a branch/version preview');
    if (scene === 'ordinary') {
        check(page.url() === target, 'Ordinary player opened a URL with a verification override');
        const watch = () => {
            const evidence = window.previewVerification = {widget:false,prompt:false};
            new MutationObserver(records => {
                const box = document.getElementById('turnstile-widget');
                if (box && (box.childElementCount || records.some(r => (r.target === box || box.contains(r.target)) &&
                    Array.from(r.addedNodes).some(n => n.nodeType === 1)))) evidence.widget = true;
                const status = document.getElementById('panel-status');
                const title = document.getElementById('panel-title');
                if ((status?.offsetHeight && /请完成验证|正在确认验证结果/.test(status.textContent)) ||
                    (title?.offsetHeight && title.textContent === '开局验证')) evidence.prompt = true;
            }).observe(document, {childList:true,subtree:true,characterData:true});
        };
        await page.addInitScript(watch);
        await page.evaluate(watch);
        let settlements = 0, captchaFrames = 0, blockedSDK = 0;
        page.on('request', request => {
            const url = new URL(request.url());
            if (url.origin === target.slice(0,-1) && url.pathname === '/api/rounds/settle') settlements++;
            if (url.hostname === 'challenges.cloudflare.com' && request.isNavigationRequest()) captchaFrames++;
        });
        const responseFor = path => page.waitForResponse(r => new URL(r.url()).pathname === path &&
            r.request().method() === 'POST', {timeout:25000});
        const priorMatches = new Set(), priorRounds = new Set();
        let firstVisitor;
        out.ordinaryPlay = [];
        for (const step of ['first','restart','sdk-unavailable']) {
            const blockSDK = step === 'sdk-unavailable';
            if (blockSDK) {
                await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js*', route => {
                    blockedSDK++;
                    return route.abort('blockedbyclient');
                });
                await page.reload({waitUntil:'domcontentloaded'});
                await layout('Menu',25000);
            }
            const [match,round] = await Promise.all([responseFor('/api/matches'),responseFor('/api/rounds'),enter(1)]);
            const request = match.request().postDataJSON();
            const matchData = await match.json(), roundData = await round.json();
            check(match.ok() && matchData.mode === 1 && typeof matchData.token === 'string' && matchData.token.length > 0 &&
                !priorMatches.has(matchData.token) && request.mode === 1 && !('token' in request) &&
                !new URL(match.url()).search, 'Expected a fresh server-issued ordinary match without a CAPTCHA token');
            check(round.ok() && typeof roundData.round === 'string' && roundData.round.length > 0 &&
                !priorRounds.has(roundData.round) && !new URL(round.url()).search, 'Expected a fresh ordinary server round');
            priorMatches.add(matchData.token);
            priorRounds.add(roundData.round);
            await page.keyboard.press('ArrowRight',{delay:75});
            if (step !== 'restart') await snap(blockSDK ? 'ordinary-solo-sdk-unavailable' : 'ordinary-solo');
            const [ended] = await Promise.all([responseFor('/api/matches/end'),back()]);
            check(ended.ok() && (await ended.json()).ended === true, 'Leaving the ordinary match did not close it');
            const state = await page.evaluate(() => ({...window.previewVerification,sdkLoaded:typeof window.turnstile?.render === 'function'}));
            check(!state.widget && !state.prompt && !captchaFrames, 'An ordinary match displayed a CAPTCHA');
            if (blockSDK) check(blockedSDK > 0 && !state.sdkLoaded, 'SDK blocking fixture did not take effect');
            const scores = await board();
            check(typeof scores.me === 'string' && !scores.entries.some(row => row.name === scores.me) && !settlements,
                'Leaving an unfinished ordinary match changed its fresh guest score');
            if (firstVisitor) check(scores.me === firstVisitor, 'Returning or reloading lost the ordinary guest identity');
            firstVisitor = scores.me;
            out.ordinaryPlay.push({step,mode:1,match:match.status(),round:round.status(),ended:ended.status(),tokenSubmitted:false,
                ...state,captchaFrames,blockedSDK,settlements,score:0});
        }
        const separateIdentity = await page.evaluate(async () => {
            const response = await fetch('/api/leaderboard?verification=test',{cache:'no-store'});
            return response.ok && (await response.json()).me === null;
        });
        check(separateIdentity,'Ordinary guest identity leaked into the test leaderboard');
        out.separateTestIdentity = true;
        return;
    }
    if (scene === 'menu') {
        await back();
        await snap('normal-menu');
        await popup('#game-home', 'https://www.lily.lat/');
        await page.locator('#game-help').click();
        await checkView('settings');
        out.versionLabel = (await page.locator('#game-version').textContent()).trim();
        const original = await page.evaluate(() => String(window.cr_getC2Runtime().versionstr));
        check(original.length > 0 && out.versionLabel.includes(original), 'Game version differs from the engine');
        await popup('#game-version', 'https://github.com/jacklilyhello/CF-tank-trouble-2/');
        await snap('settings');
        await back();
        const geometry = () => page.evaluate(() => {
            const shell = document.querySelector('#game-shell');
            const rect = document.querySelector('#c2canvas').getBoundingClientRect();
            return {native: document.fullscreenElement === shell, fallback: shell.classList.contains('viewport-fullscreen'),
                ratio:rect.width / rect.height, allInside:['#game-back','#game-help','#game-ranking','#c2canvas','#game-panel'].every(s => shell.contains(document.querySelector(s)))};
        });
        const before = await geometry();
        await page.locator('#game-fullscreen').click();
        await page.waitForFunction(() => !!document.fullscreenElement || document.querySelector('#game-shell').classList.contains('viewport-fullscreen'));
        out.fullscreen = await geometry();
        check(out.fullscreen.allInside && Math.abs(out.fullscreen.ratio - before.ratio) < .025, 'Fullscreen changed aspect or omitted controls');
        await snap('fullscreen-menu');
        await page.locator('#game-help').click();
        await checkView('settings');
        await back();
        await page.locator('#game-fullscreen').click();
        await page.waitForFunction(() => !document.fullscreenElement && !document.querySelector('#game-shell').classList.contains('viewport-fullscreen'));
        await page.locator('#game-fullscreen').click();
        await page.waitForFunction(() => !!document.fullscreenElement || document.querySelector('#game-shell').classList.contains('viewport-fullscreen'));
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.fullscreenElement && !document.querySelector('#game-shell').classList.contains('viewport-fullscreen'));
        out.exits = ['button','Escape'];
        // A one-request 503 exercises the reload button; the retry reaches the live preview D1.
        await page.route('**/api/leaderboard*', route => route.fulfill({
            status:503, contentType:'application/json', body:JSON.stringify({error:'暂时无法连接排行榜'})
        }), {times:1});
        await page.locator('#game-ranking').click();
        await checkView('ranking');
        await page.locator('#ranking-retry').waitFor({state:'visible'});
        const [retried] = await Promise.all([
            page.waitForResponse(r => new URL(r.url()).pathname === '/api/leaderboard'),
            page.locator('#ranking-retry').click()
        ]);
        check(retried.ok(), 'Leaderboard retry did not reach the live database');
        const publicBoard = await retried.json();
        if (publicBoard.entries.length) await page.locator('#ranking-rows tr').first().waitFor();
        else await page.waitForFunction(() => document.querySelector('#panel-status').textContent.includes('暂无成绩'));
        out.leaderboardRetry = 'temporary 503 followed by a successful live response';
        out.leaderboardRows = publicBoard.entries.length;
        await snap('leaderboard');
        await back();
        // Leave the genuine official widget visible even if it solves immediately.
        // Delay only the match POST while the user returns to the menu.
        let release;
        const hold = new Promise(resolve => { release = resolve; });
        const handle = async route => { await hold; await route.continue().catch(() => {}); };
        const matchRoute = /\/api\/matches(?:\?|$)/;
        await page.route(matchRoute, handle);
        try {
            await selectMode(2);
            await checkView('verify');
            await page.waitForFunction(() => document.getElementById('turnstile-widget').childElementCount > 0 &&
                document.getElementById('panel-title').textContent === '开局验证');
            await snap('verification');
            await back();
        } finally {
            release();
            await page.unroute(matchRoute, handle);
        }
        await page.route('**/api/challenges*', route => route.fulfill({status:503,contentType:'application/json',
            body:JSON.stringify({error:'开局验证暂不可用'})}), {times:1});
        await selectMode(2);
        await page.locator('#verify-retry').waitFor({state:'visible'});
        await page.locator('#verify-retry').click();
        await layout('2 Player Control',45000);
        out.verificationRetry = 'real verified match after a temporary challenge-request failure';
        await back();
        await enter(2);
        await back();
        await enter(1);
        out.returnedFrom = ['menu','settings','fullscreen settings','leaderboard','verification','ready','match'];
        return;
    }
    if (scene === 'keys') {
        const binding = id => page.locator('[data-bind="' + id + '"]');
        async function bind(id, key) {
            await binding(id).click();
            await page.keyboard.press(key);
        }
        const desired = {P1Up_:'KeyB', P2Up_:'KeyC', P4Up_:'KeyV', P3Fire_:'Digit0', P3Up_:'Digit8',
            P3Left_:'Digit4', P3Down_:'Digit5', P3Right_:'Digit6'};
        const defaults = {};
        await page.locator('#game-help').click();
        await checkView('settings');
        for (const id of Object.keys(desired)) defaults[id] = await binding(id).textContent();
        await bind('P3Fire_', 'KeyY');
        const conflict = await page.locator('#panel-status').textContent();
        check(/P4/.test(conflict) && /准备|开火|fire/i.test(conflict), 'Conflict omitted its player or action');
        await page.locator('#keys-cancel').click();
        await panel.waitFor({state:'hidden'});
        await page.locator('#game-help').click();
        check(await binding('P3Fire_').textContent() === defaults.P3Fire_, 'Cancel changed a binding');
        const edited = {};
        for (const [id, key] of Object.entries(desired)) {
            await bind(id, key);
            edited[id] = await binding(id).textContent();
            check(edited[id] !== defaults[id], 'Binding did not change for ' + id);
        }
        await snap('four-players-rebound');
        await page.locator('#keys-save').click();
        await page.reload({waitUntil:'domcontentloaded'});
        await layout('Menu', 25000);
        await page.locator('#game-help').click();
        for (const [id,label] of Object.entries(edited)) check(await binding(id).textContent() === label, 'Reload lost ' + id);
        out.persisted = edited;
        await back();
        await enter(4, async () => {
            const expected = [{up:66}, {up:67}, {fire:48,up:56,left:52,down:53,right:54}, {up:86,fire:89}];
            for (const [i, keys] of expected.entries()) {
                for (const [k, code] of Object.entries(keys)) check(out.bindings[i][k] === code, 'Original binding mismatch for P' + (i+1) + ' ' + k);
            }
            const hints = await page.evaluate(() => [121,124,122,120,123].map(i => window.cr_getC2Runtime().types_by_index[i].instances[0].text));
            check(hints.join(',') === '0,8,4,5,6', 'Blue player ready hints do not show saved top-row controls');
            out.p3ReadyHints = hints;
            const names = await page.evaluate(() => {
                const rt = window.cr_getC2Runtime();
                return [148,149,150,151].map((type,i) => {
                    const elem = rt.types_by_index[type].instances[0].elem;
                    const rect = elem.getBoundingClientRect();
                    return {player:i+1, x:rect.x + rect.width/2, y:rect.y + rect.height/2};
                }).sort((a,b) => a.x-b.x);
            });
            check(names.map(n => n.player).join(',') === '2,4,1,3', 'Four name fields are out of order');
            for (const input of names) {
                await page.mouse.click(input.x, input.y);
                await page.keyboard.press('ControlOrMeta+a');
                await page.keyboard.type('qym0' + input.player, {delay:50});
                check(await page.evaluate(n => document.activeElement.value === 'qym0' + n, input.player), 'Player name did not receive typing');
            }
            const readReady = () => page.evaluate(() => {
                const rt = window.cr_getC2Runtime();
                return [1,2,3,4].map(p => rt.all_global_vars.find(v => v.name === 'KeyP' + p).getValue());
            });
            check((await readReady()).every(v => v === 0), 'Typing readied a player');
            // Clicking an empty area of the canvas ends name editing without altering keys.
            const canvas = await page.locator('#c2canvas').boundingBox();
            await page.mouse.click(canvas.x + canvas.width * .47, canvas.y + canvas.height * .17);
            await press([96], 80);
            check((await readReady())[2] === 0, 'Numpad0 was retained as a top-row alias');
            await press([48], 80);
            check((await readReady())[2] !== 0, 'Top-row 0 did not ready P3');
            await snap('p3-ready-top-row');
        });
        await drive(4);
        await snap('p3-moved-turned-fired');
        await back();
        await page.locator('#game-help').click();
        await page.locator('#keys-default').click();
        for (const [id,label] of Object.entries(defaults)) check(await binding(id).textContent() === label, 'Restore missed ' + id);
        await page.locator('#keys-save').click();
        await page.reload({waitUntil:'domcontentloaded'});
        await layout('Menu', 25000);
        await page.locator('#game-help').click();
        for (const [id,label] of Object.entries(defaults)) check(await binding(id).textContent() === label, 'Default failed to persist for ' + id);
        out.restored = defaults;
        return;
    }

    // Use two isolated cookie jars. Replay only requests produced by a valid native-input
    // session, keeping full request bodies, cookies and tokens out of reports and artifacts.
    const viewer = await browser.newContext();
    let winningReplies = [];
    let matchBody;
    let matchPath;
    page.on('response', response => {
        if (new URL(response.url()).pathname === '/api/matches' && response.ok() && !matchBody) {
            matchBody = response.request().postData();
            const u = new URL(response.url()); matchPath = u.pathname + u.search;
        }
    });
    await page.evaluate(() => {
        const send = window.fetch.bind(window);
        window.visitorWinningReceipts = [];
        window.fetch = async (input, options) => {
            const url = new URL(input instanceof Request ? input.url : input,location.href);
            if (url.origin !== location.origin || url.pathname !== '/api/rounds/settle' || window.visitorWinningReceipts.length)
                return send(input, options);
            // Keep both calls inside this Chromium page. Browser Run's APIRequestContext
            // has a different network path from the page that plays the match.
            const request = new Request(input,options);
            const replies = await Promise.all([send(request.clone()),send(request)]);
            const receipts = await Promise.all(replies.map(async r => {
                const {settled,credited} = await r.clone().json();
                return {status:r.status,settled,credited};
            }));
            const winner = receipts.findIndex(r => r.credited === true);
            if (winner !== -1) window.visitorWinningReceipts = receipts;
            return replies[winner !== -1 ? winner : 0];
        };
    });
    try {
        const observer = await viewer.newPage();
        await observer.goto(target + '?verification=test', {waitUntil:'domcontentloaded'});
        await observer.locator('#game-ranking').click();
        const greenScore = () => page.evaluate(() => Number(window.cr_getC2Runtime().all_global_vars
            .find(v => v.name === 'GreenScore').getValue()));
        let initialGreen;
        await enter(1, async () => { initialGreen = await greenScore(); });
        const original = await board();
        check(typeof original.me === 'string', 'Missing public guest name');
        const total = b => b.entries.find(row => row.name === original.me)?.score || 0;
        const initial = total(original);
        check(matchBody && matchPath, 'No verified match request');
        const denied = await page.evaluate(async ({body,path}) => {
            const send = async data => {
                const r = await fetch(path, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
                return r.status;
            };
            const request = JSON.parse(body);
            return {spent:await send(request),missing:await send({...request,token:''})};
        }, {body:matchBody,path:matchPath});
        check(Object.values(denied).every(s => s >= 400 && s < 500), 'Consumed or missing verification accepted');
        out.gateRejections = denied;
        await playForSoloPoint(page, out.bindings[0], press, async () => {
            winningReplies = await page.evaluate(() => window.visitorWinningReceipts);
            return winningReplies.length > 0;
        });
        winningReplies = await page.evaluate(() => window.visitorWinningReceipts);
        check(winningReplies.length > 0, 'No original solo scoring round observed');
        check(winningReplies.length === 2 && winningReplies.every(r => r.status >= 200 && r.status < 300 && r.settled === true) &&
            winningReplies.filter(r => r.credited === true).length === 1 &&
            winningReplies.filter(r => r.credited === false).length === 1, 'Concurrent settlement did not return two finalized receipts with exactly one credit');
        const finalGreen = await greenScore();
        check(finalGreen === initialGreen + 1, 'The credited round did not add one original GreenScore');
        out.originalGreenScore = {before:initialGreen, after:finalGreen};
        out.concurrentSettlement = winningReplies;
        await back();
        await page.reload({waitUntil:'domcontentloaded'});
        const refreshed = await board();
        check(refreshed.me === original.me && total(refreshed) === initial+1, 'Refresh did not retain exactly one point');
        await observer.reload({waitUntil:'domcontentloaded'});
        async function showScoredRow(viewerPage, isScorer) {
            const rows = viewerPage.locator('#ranking-rows tr');
            const row = rows.filter({has:viewerPage.getByRole('cell', {name:original.me, exact:true})});
            let button = viewerPage.locator('#game-ranking');
            let loaded = 0;
            for (;;) {
                const [response] = await Promise.all([
                    viewerPage.waitForResponse(r => new URL(r.url()).pathname === '/api/leaderboard'), button.click()
                ]);
                check(response.ok(), 'Could not load the leaderboard');
                const data = await response.json();
                check((data.me === original.me) === isScorer, 'Leaderboard returned an unexpected visitor identity');
                loaded += data.entries.length;
                if (loaded) await rows.nth(loaded-1).waitFor({state:'visible'});
                if (await row.count() || !data.nextCursor) break;
                button = viewerPage.locator('#ranking-more');
            }
            check(await row.count() === 1, 'Expected one row with the scoring visitor name');
            await row.waitFor({state:'visible'});
            const cells = row.locator('td');
            check(await cells.nth(1).textContent() === original.me && await cells.nth(2).textContent() === String(initial+1),
                'Incorrect name or score in the leaderboard cells');
        }
        await showScoredRow(observer, false);
        out.sharedScore = initial + 1;
        const isolated = await observer.evaluate(async name => {
            const url = new URL('/api/leaderboard',location.origin);
            do {
                const response = await fetch(url,{cache:'no-store'});
                if (!response.ok) return false;
                const data = await response.json();
                if (data.me !== null || data.entries.some(row => row.name === name)) return false;
                if (!data.nextCursor) return true;
                url.searchParams.set('cursor',data.nextCursor);
            } while (true);
        },original.me);
        check(isolated, 'The credited test guest appeared on the ordinary preview leaderboard');
        out.testScoreIsolated = true;
        await showScoredRow(page, true);
        await snap('settled-board');
        await back();
        await enter(2);
        const localTotal = () => page.evaluate(() => ['GreenScore','RedScore'].reduce((n,key) =>
            n + Number(window.cr_getC2Runtime().all_global_vars.find(v => v.name === key).getValue()),0));
        const start = await localTotal();
        for (let step=0; step<100 && await localTotal() === start; step++) {
            await press(out.bindings.map(k => k.fire),110);
            await page.waitForTimeout(180);
        }
        check(await localTotal() > start,'No completed multiplayer round observed');
        const ended = r => new URL(r.url()).pathname === '/api/matches/end' && r.request().method() === 'POST';
        const [multiEnd] = await Promise.all([page.waitForResponse(ended), back()]);
        check(multiEnd.ok() && (await multiEnd.json()).ended === true,'Multiplayer session did not close');
        check(total(await board()) === initial + 1,'Multiplayer changed the public score');
        let settlements = 0;
        const countSettlement = request => {
            if (new URL(request.url()).pathname === '/api/rounds/settle' && request.method() === 'POST') settlements++;
        };
        page.on('request', countSettlement);
        try {
            const [opened] = await Promise.all([
                page.waitForResponse(r => new URL(r.url()).pathname === '/api/rounds' && r.request().method() === 'POST',
                    {timeout:60000}), enter(1)
            ]);
            check(opened.ok() && typeof (await opened.json()).round === 'string', 'Solo game did not open a server round');
            const [closed] = await Promise.all([page.waitForResponse(ended), back()]);
            check(closed.ok() && (await closed.json()).ended === true, 'Abandoned solo match did not close');
            check(settlements === 0, 'Abandoned round submitted a settlement before the match closed');
            check(total(await board()) === initial + 1, 'Leaving an unsettled game added a point');
            out.abandonedRound = {opened:opened.status(), closed:closed.status(), settlementRequests:settlements, score:initial+1};
            out.multiplayerAndAbandoned = 'score unchanged';
        } finally { page.off('request',countSettlement); }
    } finally { await viewer.close(); }
}
module.exports = {featureTrial};
