const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { contentTypes, gameFiles, productionReference, referenceManifest, sha256 } = require('./game-reference.cjs');

const sites = {
    preview: 'https://migrate-cloudflare-game-tank-trouble-2-game.lilyya.workers.dev',
    domain: 'https://game6.lily.lat',
};
const repository = 'jacklilyhello/CF-tank-trouble-2';

function readPreviewTarget(event) {
    const line = event.pull_request?.body?.match(/^Preview URL: (https:\/\/\S+)[ \t]*\r?$/m);
    const address = event.inputs?.preview_url ?? line?.[1];
    assert.ok(typeof address === 'string' &&
        /^https:\/\/(?:(?:[a-z0-9-]+-)?tank-trouble-2-game\.lilyya\.workers\.dev|game6\.lily\.lat)\/?$/.test(address),
        'Supply an authorized HTTPS root URL.');
    return new URL(address);
}

function save(directory, name, data) {
    fs.writeFileSync(path.join(directory, name), JSON.stringify(data, null, 2) + '\n');
}

async function measure(site, check) {
    const requested = new URL(check.pathname, site);
    assert.equal(requested.origin, site);
    const row = { pathname: check.pathname, host: requested.host, started: new Date().toISOString() };
    try {
        const response = await fetch(requested, {
            headers: check.expectedMime === contentTypes.html.source ? { Accept: 'text/html,application/xhtml+xml' } : undefined,
            redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(30000),
        });
        row.host = new URL(response.url).host;
        row.status = response.status;
        row.cloudflareRay = response.headers.get('cf-ray');
        row.cfMitigated = response.headers.get('cf-mitigated');
        const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        row.mime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime) ? mime : 'invalid';
        const bytes = Buffer.from(await response.arrayBuffer());
        row.bytes = bytes.length;
        row.sha256 = sha256(bytes);
        if (row.status >= 400 && row.mime === 'text/html') {
            row.errorTitle = bytes.toString('utf8', 0, 4096).match(/<title>([^<]{1,120})<\/title>/i)?.[1];
        }
        if (check.kind === 'version' && row.status === 200) {
            const commit = JSON.parse(bytes).commit;
            row.liveCommit = /^[a-f0-9]{40}$/.test(commit) ? commit : 'invalid';
        }
    } catch (error) {
        row.error = error.name;
    }
    row.finished = new Date().toISOString();
    return row;
}

function isChallengeCandidate(row) {
    return !row.error && row.host === 'game6.lily.lat' && row.status === 403 &&
        /^[\da-f]{16}-[A-Z]{3}$/i.test(row.cloudflareRay || '');
}

// A completed build can reach an edge before all requests at that edge see the new alias.
// Record readiness separately. The subsequent 152 observations run once and keep their own verdicts.
async function waitForPreview(site, manifest, directory) {
    const readings = [];
    let consecutive = 0;
    for (let poll = 0; poll < 24; poll++) {
        const row = await measure(site, manifest.checks[0]);
        readings.push(row);
        save(directory, 'preview-readiness.json', readings);
        console.log('Preview readiness', row.status, row.liveCommit, row.cloudflareRay);
        assert.ok(!row.error && row.status === 200 && !row.cfMitigated && /^[a-f0-9]{40}$/.test(row.liveCommit),
            'Invalid preview readiness response; see preview-readiness.json');
        consecutive = row.liveCommit === manifest.commit ? consecutive + 1 : 0;
        if (consecutive === 3) return;
        if (poll < 23) await new Promise(resolve => setTimeout(resolve, 5000));
    }
    throw new Error('Preview alias did not stabilize on the expected commit; see preview-readiness.json');
}

function matchingEvent(row, events) {
    const ray = row.cloudflareRay.split('-')[0].toLowerCase();
    return events.find(event => {
        // GraphQL event timestamps have one-second precision.
        const time = Date.parse(event.datetime);
        return event.rayName?.toLowerCase() === ray && event.clientRequestHTTPHost === row.host &&
            event.clientRequestPath === new URL(row.pathname, sites.domain).pathname &&
            time >= Date.parse(row.started) - 1000 && time <= Date.parse(row.finished) + 1000 &&
            ['challenge', 'jschallenge', 'managedchallenge'].includes(String(event.action).toLowerCase().replaceAll('_', ''));
    });
}

function classify(row, check, manifest, group, events) {
    if (row.error || row.host !== new URL(sites[group]).host) return 'failed';
    if (group === 'domain' && isChallengeCandidate(row)) {
        if (row.cfMitigated === 'challenge' && row.mime === 'text/html') return 'challenge-header';
        if (row.cfMitigated == null && matchingEvent(row, events)) return 'challenge-event';
    }
    if (row.status !== check.expectedStatus || row.cfMitigated != null) return 'failed';
    if (check.kind === 'missing') {
        if (!new RegExp(check.expectedMime).test(row.mime)) return 'failed';
        if (row.sha256 === check.expectedSha256) return 'repository-404';
        // Wrangler may use its documented routing fallback for a missing file.
        return row.sha256 === sha256('Not found') ? 'static-404' : 'failed';
    }
    if (!new RegExp(check.expectedMime).test(row.mime) || row.sha256 !== check.expectedSha256) return 'failed';
    if (check.kind === 'version' && row.liveCommit !== manifest.commit) return 'failed';
    return 'matched';
}

function summarize(raw, manifest, events, directory) {
    assert.equal(raw.rows.length, manifest.checks.length);
    const result = { site: sites[raw.group], expectedCommit: manifest.commit, runId: raw.runId,
        attempt: raw.attempt, matched: 0, confirmedChallenges: 0, failures: 0, observedVersions: [], rows: [] };
    const table = ['| Path | Expected HTTP | Actual HTTP | MIME | Result | Ray ID |',
        '| --- | ---: | ---: | --- | --- | --- |'];
    const candidates = [];
    for (let i = 0; i < raw.rows.length; i++) {
        const row = raw.rows[i];
        const check = manifest.checks[i];
        assert.equal(row.pathname, check.pathname);
        const finding = classify(row, check, manifest, raw.group, events);
        const evidence = { ...check, ...row, finding };
        if (finding === 'failed') {
            result.failures++;
            if (isChallengeCandidate(row)) candidates.push(row);
        } else if (finding.startsWith('challenge-')) {
            result.confirmedChallenges++;
            if (finding === 'challenge-event') evidence.securityEvent = matchingEvent(row, events);
        } else {
            result.matched++;
            if (check.kind === 'version') result.observedVersions.push(row.liveCommit);
        }
        result.rows.push(evidence);
        console.log(JSON.stringify(evidence));
        table.push(`| \`${row.pathname}\` | ${check.expectedStatus} | ${row.status ?? '—'} | \`${row.mime ?? '—'}\` | ${finding} | \`${row.cloudflareRay ?? '—'}\` |`);
    }
    save(directory, 'report.json', result);
    save(directory, 'challenge-candidates.json', { runId: raw.runId, attempt: raw.attempt, rows: candidates });
    const title = raw.group === 'preview' ? 'Named preview' : 'Anonymous custom-domain HTTP';
    const summary = [
        '## ' + title, '',
        `Host \`${new URL(result.site).host}\` · reference \`${manifest.commit}\``,
        '',
        `${result.matched}/${raw.rows.length} responses matched. ${result.confirmedChallenges} confirmed Cloudflare challenges. ${result.failures} unexplained or incorrect responses.`,
        `Verified version responses: ${result.observedVersions.length}/2. Challenged requests supply no evidence of file contents or deployed SHA.`,
        '', ...table, '',
    ];
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n'));
    assert.equal(result.failures, 0, 'Unexplained responses or content mismatches; see the report and challenge candidates.');
    if (result.confirmedChallenges) console.warn('::warning::Confirmed challenges prevented complete anonymous HTTP validation. See Browser Run for content acceptance.');
}

async function main() {
    const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const pr = event.pull_request;
    assert.equal(event.repository.full_name, repository);
    assert.equal(pr.head.repo.full_name, repository);
    assert.equal(pr.base.ref, 'main');
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), pr.head.sha);
    const group = process.env.HTTP_GROUP;
    assert.ok(Object.hasOwn(sites, group));
    const commit = group === 'preview' ? pr.head.sha : productionReference;
    const manifest = referenceManifest(commit);
    const directory = process.env.EVIDENCE_DIR;
    fs.mkdirSync(directory, { recursive: true });
    save(directory, 'reference.json', manifest);
    const replay = process.argv[2] === 'correlate';
    let raw, events = [];
    if (replay) {
        ({ raw, events } = require('./security-event-evidence.cjs').loadEvidence(event, group, commit, directory));
    } else {
        if (group === 'preview') await waitForPreview(sites.preview, manifest, directory);
        raw = { schemaVersion: 1, repository, pr: pr.number, headCommit: pr.head.sha, expectedCommit: commit,
            group, site: sites[group], runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, rows: [] };
        const checks = manifest.checks;
        // Keep the two version gates outside the batches of file requests.
        raw.rows.push(await measure(raw.site, checks[0]));
        for (let i = 1; i < checks.length - 1; i += 8) {
            const batch = checks.slice(i, Math.min(i + 8, checks.length - 1));
            raw.rows.push(...await Promise.all(batch.map(check => measure(raw.site, check))));
        }
        raw.rows.push(await measure(raw.site, checks.at(-1)));
    }
    save(directory, 'raw.json', raw);
    const digest = sha256(fs.readFileSync(path.join(directory, 'raw.json')));
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Raw report SHA-256: \`${digest}\`\n\n`);
    summarize(raw, manifest, events, directory);
}

module.exports = { readPreviewTarget, gameFiles, contentTypes, sha256 };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
