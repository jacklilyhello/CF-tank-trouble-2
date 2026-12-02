const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { readPreviewTarget } = require('./check-preview-files.cjs');
const { referenceManifest } = require('./game-reference.cjs');
const { inspectFiles } = require('./browser-files-studio.js');
const { runProgram,runStudioScene } = require('./browser-studio.js');
const { exerciseWeapon } = require('./weapon-trial.cjs');
const { featureTrial } = require('./menu-trial.cjs');
const { fullscreenFallback } = require('./fullscreen-fallback.cjs');

async function play() {
    assert.equal(process.env.GITHUB_ACTIONS,'true');
    const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
    const target = readPreviewTarget(event).href;
    const commit = process.env.EXPECTED_SHA;
    assert.match(commit,/^[0-9a-f]{40}$/);
    const evidence = process.env.EVIDENCE_DIR;
    fs.mkdirSync(evidence,{recursive:true});
    const hosted = process.env.BROWSER_PROVIDER === 'github';
    const sceneName = process.env.GAME_SCENE;
    const scenes = ['services','menu','fullscreen-fallback','keys','visitors','missile-3','controls','real'];
    if (hosted) assert.ok(scenes.includes(sceneName) && sceneName !== 'real', 'Unknown hosted test scenario');
    async function connect() {
        if (hosted) return chromium.launch({executablePath:process.env.CHROME_BIN,
            args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
        const account = process.env.CLOUDFLARE_ACCOUNT_ID;
        assert.match(account || '',/^[0-9a-f]{32}$/,'Missing Cloudflare account ID');
        assert.ok(process.env.CLOUDFLARE_BROWSER_API_TOKEN,'Missing Cloudflare Browser Run token');
        const endpoint = 'wss://api.cloudflare.com/client/v4/accounts/' + account + '/browser-run/devtools/browser';
        return chromium.connectOverCDP(endpoint,{
            headers:{Authorization:'Bearer ' + process.env.CLOUDFLARE_BROWSER_API_TOKEN},timeout:60000
        });
    }
    const browser = await connect();
    const failed = [];
    try {
        if (!hosted) {
            const files = await inspectFiles(browser,target,referenceManifest(commit));
            fs.writeFileSync(path.join(evidence,'files.json'),JSON.stringify(files,null,2));
            assert.ok(files.passed,'Preview file or version mismatch, see files.json');
        }
        const environment = hosted ? 'GitHub-hosted Linux Chromium' : 'Cloudflare Browser Run Chromium';
        for (const scene of hosted ? [sceneName] : scenes) {
            const result = await runProgram({browser},{target,commit,scene,environment,screenshots:true},runStudioScene,exerciseWeapon,featureTrial,fullscreenFallback);
            for (const [i,trial] of (result.trials || [result]).entries()) {
                for (const pic of trial.screenshots || []) {
                    assert.match(pic.label,/^[a-z0-9-]+$/i);
                    const name = [scene,i+1,pic.label].join('-') + '.jpg';
                    fs.writeFileSync(path.join(evidence,name),Buffer.from(pic.base64,'base64'));
                    delete pic.base64;
                    pic.file = name;
                }
            }
            fs.writeFileSync(path.join(evidence,scene + '.json'),JSON.stringify(result,null,2));
            for (const trial of result.trials || [result]) {
                console.log(environment,trial.scene,trial.passed ? 'passed' : trial.error || 'failed');
            }
            if (!result.passed) failed.push(scene);
        }
    } finally { await browser.close(); }
    assert.deepEqual(failed,[],'Inspect the evidence for each failed scene');
}
play().catch(error => { console.error(error.message); process.exitCode = 1; });
