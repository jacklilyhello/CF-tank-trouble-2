const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function targetKind(host) {
    if (host === 'tank-trouble-2-game.lilyya.workers.dev') return 'Worker development URL';
    if (host === 'game6.lily.lat') return 'custom domain';
    if (/^[a-z0-9-]+-tank-trouble-2-game\.lilyya\.workers\.dev$/.test(host)) return 'Worker preview';
}

function readPreviewTarget(event) {
    const line = event.pull_request?.body?.match(/^Preview URL: (https:\/\/\S+)[ \t]*\r?$/m);
    const address = event.inputs?.preview_url ?? line?.[1];
    assert.ok(typeof address === 'string' && /^https:\/\/[a-z0-9.-]+\/?$/.test(address),
        'Supply an HTTPS root URL.');
    const site = new URL(address);
    assert.ok(targetKind(site.host), 'Supply an authorized tank-trouble-2-game host.');
    return site;
}

function gameFiles() {
    const offline = fs.readFileSync('offline.appcache', 'utf8').replace(/\r\n/g, '\n');
    const cached = offline.split('CACHE:\n')[1].split('\nNETWORK:')[0];
    const files = new Set(cached.trim().split('\n').map(decodeURIComponent));
    for (const name of fs.readdirSync('fonts').filter(name => /\.(?:css|woff2?)$/.test(name))) {
        files.add('fonts/' + name);
    }
    for (const file of ['index.html', 'data.js', 'js/c2runtime.js', 'js/main.js',
        'js/eb14e23ad0e87289c77974272595d71e7b61790f.js', 'images/tilemap.png',
        'appmanifest.json', 'sw.js', 'offline.appcache']) files.add(file);
    return [...files];
}

const contentTypes = {
    html: /^text\/html$/, js: /^(application|text)\/(java|ecma)script$/,
    json: /^application\/(manifest\+)?json$/, png: /^image\/png$/, css: /^text\/css$/,
    txt: /^text\/plain$/, woff: /^(font\/woff|application\/(font-woff|x-font-woff))$/,
    woff2: /^(font\/woff2|application\/font-woff2)$/, ogg: /^(audio|application)\/ogg$/,
    m4a: /^(audio\/(mp4|m4a|x-m4a)|video\/mp4)$/, appcache: /^text\/cache-manifest$/,
};

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

async function checkPreviewFiles() {
    const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const repository = 'jacklilyhello/CF-tank-trouble-2';
    const pr = event.pull_request;
    assert.equal(event.repository.full_name, repository);
    assert.equal(pr.head.repo.full_name, repository);
    assert.equal(pr.base.ref, 'main');
    assert.match(pr.head.sha, /^[a-f0-9]{40}$/);
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), pr.head.sha);
    const site = readPreviewTarget(event);
    const summary = [
        '## Live static files',
        '',
        `${targetKind(site.host)}: \`${site.host}\`. PR #${pr.number}, commit \`${pr.head.sha}\`.`,
        '',
        '| Path | HTTP | MIME | Live SHA-256 | Check |',
        '| --- | ---: | --- | --- | --- |',
    ];
    const checks = gameFiles().map(file => ({ pathname: '/' + file, file }));
    checks.unshift({ pathname: '/version.json', version: true }, { pathname: '/', file: 'index.html' });
    checks.push({ pathname: '/missing-preview-static-file.png', file: '404.html', status: 404 });
    checks.push({ pathname: '/version.json', version: true });
    let failures = 0;

    async function verify({ pathname, file, version, status = 200 }) {
        const extension = version ? 'json' : path.extname(file).slice(1);
        const expectedType = contentTypes[extension];
        const expectedHash = version ? undefined : sha256(fs.readFileSync(file));
        const evidence = { pathname, host: site.host, targetKind: targetKind(site.host), expectedStatus: status };
        if (status === 404) evidence.repository404Hash = expectedHash;
        else Object.assign(evidence, { expectedMime: expectedType.source, expectedHash });
        try {
            const response = await fetch(new URL(pathname, site), {
                headers: extension === 'html' ? { Accept: 'text/html,application/xhtml+xml' } : undefined,
                redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000),
            });
            const bytes = Buffer.from(await response.arrayBuffer());
            evidence.status = response.status;
            evidence.host = new URL(response.url).host;
            evidence.cloudflareRay = response.headers.get('cf-ray');
            const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
            evidence.mime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime) ? mime : 'invalid';
            evidence.sha256 = sha256(bytes);
            if (response.status >= 400 && evidence.mime === 'text/html') {
                evidence.errorTitle = bytes.toString('utf8', 0, 4096).match(/<title>([^<]{1,120})<\/title>/i)?.[1];
            }
            if (status === 404) {
                const repositoryPage = evidence.sha256 === expectedHash;
                // Both an unavailable Worker and a missing file can return HTTP 404.
                // The unavailable Worker page was observed in Actions run 46683352904.
                const platformPage = evidence.sha256 === '2000e6b28a1517ba1268e1649cd3163326ef839492edfdba31e8959830580976' ||
                    /(?:nothing (?:is )?here yet|unknown worker|worker not found|error \d+.*cloudflare|cloudflare.*error \d+)/i.test(evidence.errorTitle || '');
                evidence.notFoundBody = repositoryPage ? 'repository 404.html' :
                    platformPage ? 'Cloudflare worker unavailable' : 'other response';
                evidence.passed = evidence.host === site.host && response.status === 404 && !platformPage;
                return evidence;
            }
            if (version) {
                const commit = JSON.parse(bytes).commit;
                evidence.liveCommit = /^[0-9a-f]{40}$/.test(commit) ? commit : 'invalid';
            }
            evidence.passed = evidence.host === site.host && response.status === status &&
                expectedType.test(evidence.mime) &&
                (version ? evidence.liveCommit === pr.head.sha : evidence.sha256 === expectedHash);
        } catch (error) {
            evidence.error = error.name;
            evidence.passed = false;
        }
        return evidence;
    }

    for (let index = 0; index < checks.length; index += 8) {
        const rows = await Promise.all(checks.slice(index, index + 8).map(verify));
        for (const row of rows) {
            console.log(JSON.stringify(row));
            if (!row.passed) failures++;
            const label = [row.passed ? 'Pass' : 'Fail', row.notFoundBody].filter(Boolean).join(' · ');
            summary.push(`| \`${row.pathname}\` | ${row.status ?? '—'} | \`${row.mime ?? '—'}\` | \`${row.sha256 ?? '—'}\` | ${label} |`);
        }
    }
    summary.push('', `${checks.length - failures} of ${checks.length} checks passed. The job log includes source hashes and observed version SHAs.`);
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
    assert.equal(failures, 0, 'See per-file results in the job summary and JSON log.');
}

module.exports = { readPreviewTarget, gameFiles, contentTypes, sha256 };
if (require.main === module) {
    checkPreviewFiles().catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
