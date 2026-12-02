// Re-evaluate an existing GitHub artifact against an owner's authenticated Cloudflare event export.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sha256 } = require('./game-reference.cjs');

function github(repository, resource, json = true) {
    const bytes = execFileSync('gh', ['api', 'repos/' + repository + '/' + resource], { maxBuffer: 20 * 1024 * 1024 });
    return json ? JSON.parse(bytes) : bytes;
}

function loadEvidence(event, group, commit, directory) {
    const pr = event.pull_request;
    const repo = event.repository.full_name;
    const marker = new RegExp('^Security evidence for ' + pr.head.sha + ': ([1-9][0-9]*)[ \\t]*\\r?$', 'm');
    const id = pr.body.match(marker)?.[1];
    assert.ok(id, 'Add the owner evidence comment ID for this exact PR head.');
    const comment = github(repo, 'issues/comments/' + id);
    assert.equal(comment.user.login, event.repository.owner.login);
    assert.equal(comment.author_association, 'OWNER');
    assert.equal(comment.issue_url, 'https://api.github.com/repos/' + repo + '/issues/' + pr.number);
    // The PR body is a locator only. The owner independently attests to the Cloudflare export.
    const match = comment.body.trim().match(/^Cloudflare security evidence\s+`{3}json\s+([\s\S]+?)\s+`{3}$/);
    assert.ok(match, 'Expected a Cloudflare security evidence JSON block in the owner comment.');
    const proof = JSON.parse(match[1]);
    assert.equal(proof.zoneTag, '9c2a663ae602ff4ac1a73e97a98f2bf1');
    assert.match(String(proof.runId), /^[1-9]\d*$/);
    assert.match(String(proof.attempt), /^[1-9]\d*$/);
    assert.match(proof.rawSha256, /^[\da-f]{64}$/);
    assert.ok(Array.isArray(proof.events));
    const attempt = github(repo, 'actions/runs/' + proof.runId + '/attempts/' + proof.attempt);
    assert.equal(attempt.head_sha, pr.head.sha);
    assert.equal(attempt.event, 'pull_request');
    assert.equal(attempt.path, '.github/workflows/check-preview-files.yml');
    assert.equal(attempt.head_repository.full_name, repo);

    const name = 'raw-http-' + group + '-' + proof.runId + '-' + proof.attempt;
    const listing = github(repo, 'actions/runs/' + proof.runId + '/artifacts?name=' + name);
    assert.equal(listing.total_count, 1);
    const artifact = listing.artifacts[0];
    assert.equal(artifact.name, name);
    assert.ok(!artifact.expired);
    const bytes = github(repo, 'actions/artifacts/' + artifact.id + '/zip', false);
    assert.equal('sha256:' + sha256(bytes), artifact.digest, 'GitHub artifact digest mismatch');
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'game-http-artifact-'));
    let rawBytes;
    try {
        const archive = path.join(temporary, 'artifact.zip');
        fs.writeFileSync(archive, bytes);
        rawBytes = execFileSync('unzip', ['-p', archive, 'raw.json'], { maxBuffer: 4 * 1024 * 1024 });
    } finally {
        fs.rmSync(temporary, { recursive: true, force: true });
    }
    if (group === 'domain') assert.equal(sha256(rawBytes), proof.rawSha256, 'Owner evidence references a different raw report');
    const raw = JSON.parse(rawBytes);
    assert.equal(raw.schemaVersion, 1);
    assert.equal(raw.repository, repo);
    assert.equal(raw.pr, pr.number);
    assert.equal(raw.expectedCommit, commit);
    assert.equal(raw.headCommit, pr.head.sha);
    assert.equal(raw.group, group);
    assert.equal(raw.runId, String(proof.runId));
    assert.equal(raw.attempt, String(proof.attempt));
    const events = proof.events.map(({ rayName, clientRequestHTTPHost, clientRequestPath, datetime, action, source, ruleId }) =>
        ({ rayName, clientRequestHTTPHost, clientRequestPath, datetime, action, source, ruleId }));
    const record = { dataset: 'firewallEventsAdaptive', commentId: comment.id, author: comment.user.login,
        commentUrl: comment.html_url, updated: comment.updated_at, commentSha256: sha256(comment.body),
        artifactId: artifact.id, artifactDigest: artifact.digest, rawSha256: sha256(rawBytes), zoneTag: proof.zoneTag, events };
    fs.writeFileSync(path.join(directory, 'security-evidence.json'), JSON.stringify(record, null, 2) + '\n');
    return { raw, events };
}

module.exports = { loadEvidence };
