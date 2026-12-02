// The GitHub runner embeds a reference manifest read from the deployed Git commit.
// Script Studio runs the resulting Playwright function inside Cloudflare Browser Run.
async function inspectFiles(browser, site, reference) {
    const origin = new URL(site).origin;
    const host = new URL(site).host;
    const allowed = host === 'game6.lily.lat' || host === 'tank-trouble-2-game.lilyya.workers.dev' ||
        /^[a-z0-9-]+-tank-trouble-2-game\.lilyya\.workers\.dev$/.test(host);
    if (!allowed || origin !== 'https://' + host || ![origin, origin + '/'].includes(site)) {
        throw new Error('Expected the HTTPS root URL of this game.');
    }
    if (reference.schemaVersion !== 1 || !/^[a-f0-9]{40}$/.test(reference.commit) ||
        !Array.isArray(reference.checks) || reference.checks.length < 152) {
        throw new Error('Expected the Git reference manifest containing the full deployed commit and the complete static inventory.');
    }
    const checks = reference.checks;
    if (checks[0].kind !== 'version' || checks[1].pathname !== '/' || checks.at(-1).kind !== 'version' ||
        checks.filter(c => c.kind === 'missing').length !== 1 || checks.some(c =>
            !['file', 'version', 'missing'].includes(c.kind) || !c.pathname.startsWith('/') ||
            new URL(c.pathname, origin).origin !== origin || !/^[0-9a-f]{64}$/.test(c.expectedSha256))) {
        throw new Error('Invalid reference paths, version boundaries, missing-file probe or expected hashes.');
    }
    const report = { engine: 'Cloudflare Browser Run / Playwright', origin, expectedCommit: reference.commit,
        started: new Date().toISOString(), coldContext: true, rows: [], total: checks.length, passed: false };
    const context = await browser.newContext();
    try {
        const page = await context.newPage();
        // The first request in this isolated, cookie-free context is a real document navigation.
        const response = await page.goto(origin + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
        if (!response) throw new Error('Chromium did not return a document response.');
        const headers = response.headers();
        const body = await response.body();
        const documentHash = await page.evaluate(async bytes => {
            const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
            return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
        }, Array.from(body));
        const homepage = {
            pathname: '/', method: 'navigation', finalHost: new URL(response.url()).host,
            finalPath: new URL(response.url()).pathname, status: response.status(),
            mime: (headers['content-type'] || '').split(';')[0].trim().toLowerCase(),
            bytes: body.byteLength, ray: headers['cf-ray'] || null, mitigated: headers['cf-mitigated'] || null,
            sha256: documentHash
        };
        report.navigation = homepage;
        if (new URL(page.url()).origin !== origin || new URL(response.url()).origin !== origin) {
            throw new Error('Homepage navigation left the selected origin.');
        }
        report.rows = await page.evaluate(async ({ checks, origin, homepage, commit }) => {
            async function inspect(check) {
                const row = { pathname: check.pathname, kind: check.kind, expectedStatus: check.expectedStatus,
                    expectedMime: check.expectedMime, expectedSha256: check.expectedSha256, passed: false };
                try {
                    if (check.pathname === '/') {
                        Object.assign(row, homepage);
                    } else {
                        const res = await fetch(new URL(check.pathname, origin), {
                            credentials: 'same-origin', cache: 'no-store', redirect: 'error',
                            signal: AbortSignal.timeout(15000)
                        });
                        const bytes = await res.arrayBuffer();
                        const digest = await crypto.subtle.digest('SHA-256', bytes);
                        Object.assign(row, { method: 'same-origin fetch', status: res.status,
                            finalHost: new URL(res.url).host, finalPath: new URL(res.url).pathname,
                            mime: (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(),
                            bytes: bytes.byteLength, ray: res.headers.get('cf-ray'), mitigated: res.headers.get('cf-mitigated'),
                            sha256: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') });
                        if (check.kind === 'version') {
                            const value = JSON.parse(new TextDecoder().decode(bytes)).commit;
                            row.liveCommit = typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) ? value : null;
                        }
                        if (check.kind === 'missing') {
                            if (row.sha256 === row.expectedSha256) row.missingBody = 'repository 404.html';
                            else if (bytes.byteLength <= 32 && new TextDecoder().decode(bytes).trim() === 'Not found') {
                                row.missingBody = 'Workers Static Assets Not found';
                            }
                        }
                    }
                    const validBody = check.kind === 'missing' ? Boolean(row.missingBody) : row.sha256 === row.expectedSha256;
                    row.passed = row.finalHost === location.host && row.status === row.expectedStatus &&
                        new RegExp(row.expectedMime).test(row.mime) && !row.mitigated && validBody &&
                        (check.kind !== 'version' || row.liveCommit === commit);
                } catch (error) {
                    row.error = error.name;
                }
                return row;
            }
            // Wait for the opening SHA observation, then the corpus, before checking the closing SHA.
            const rows = [await inspect(checks[0])];
            for (let i = 1; i < checks.length - 1; i += 8) {
                const batch = checks.slice(i, Math.min(i + 8, checks.length - 1));
                rows.push(...await Promise.all(batch.map(inspect)));
            }
            rows.push(await inspect(checks.at(-1)));
            return rows;
        }, { checks, origin, homepage, commit: reference.commit });
        report.passedCount = report.rows.filter(row => row.passed).length;
        report.passed = report.passedCount === report.total;
    } catch (error) {
        report.error = String(error.message).split('\n')[0].slice(0, 240);
    } finally {
        await context.close();
        report.finished = new Date().toISOString();
    }
    return report;
}

module.exports = { inspectFiles };

if (require.main === module) {
    const fs = require('node:fs');
    const [referenceFile, site] = process.argv.slice(2);
    if (!referenceFile || !site) throw new Error('Usage: node .github/browser-files-studio.js reference.json https://game6.lily.lat');
    const reference = JSON.parse(fs.readFileSync(referenceFile, 'utf8'));
    process.stdout.write('async ({ browser }) => (' + inspectFiles.toString() + ')(' +
        ['browser', JSON.stringify(site), JSON.stringify(reference)].join(', ') + ')\n');
}
