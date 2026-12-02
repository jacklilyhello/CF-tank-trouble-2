const assert = require('node:assert/strict');
const fs = require('node:fs');
const {readPreviewTarget} = require('./check-preview-files.cjs');

async function verify() {
    const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const origin = readPreviewTarget(event).origin;
    const sha = event.pull_request.head.sha;
    async function version() {
        const r = await fetch(origin + '/version.json', {cache:'no-store',redirect:'error'});
        assert.equal(r.status, 200);
        assert.equal((await r.json()).commit, sha);
    }
    await version();
    let cookie = '';
    async function post(path, body) {
        const response = await fetch(origin + path + '?verification=test', {
            method:'POST', redirect:'error', signal:AbortSignal.timeout(15000),
            headers:{'Content-Type':'application/json',Origin:origin,...(cookie ? {Cookie:cookie} : {})},
            body:JSON.stringify(body)
        });
        return response;
    }
    const started = Date.now();
    const r = await post('/api/challenges',{mode:1});
    assert.equal(r.status,200,'Preview test challenge unavailable');
    cookie = r.headers.getSetCookie().map(v => v.split(';')[0]).join('; ');
    assert.ok(cookie,'The challenge must be bound to an anonymous visitor');
    const {challenge,expires,test} = await r.json();
    assert.equal(test,true);
    assert.ok(expires > started+280000 && expires < started+320000,'Unexpected public challenge lifetime');
    // Allow the actual five-minute server deadline to elapse at Cloudflare.
    await new Promise(resolve => setTimeout(resolve, expires-Date.now()+3000));
    const response = await post('/api/matches',{challenge,mode:1,token:'XXXX.DUMMY.TOKEN.XXXX'});
    const result = await response.json();
    assert.equal(response.status,403);
    assert.equal(result.token,undefined);
    assert.match(result.error,/开局验证已过期/);
    await version();
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        'Verified preview `' + sha + '`. A fresh test challenge was rejected after ' +
        Math.floor((Date.now()-started)/1000) + ' seconds with HTTP 403 and no match credential.');
}
verify().catch(e => {console.error(e.message);process.exitCode=1;});
