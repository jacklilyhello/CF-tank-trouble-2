const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const path = require('node:path');

// This is the last Cloudflare Browser Run-verified production release, independent of PR head.
const productionReference = process.env.PRODUCTION_REFERENCE || 'dd73156262e3af82aec5b3b3e7f5975ce13b1b9e';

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

function git(...args) {
    return execFileSync('git', args, { maxBuffer: 32 * 1024 * 1024 });
}

function gameFiles(commit = 'HEAD') {
    const offline = git('show', commit + ':offline.appcache').toString().replace(/\r\n/g, '\n');
    const cached = offline.split('CACHE:\n')[1].split('\nNETWORK:')[0];
    const files = new Set(cached.trim().split('\n').map(decodeURIComponent));
    // Match the game's published JS and CSS directories, including future menu and score assets.
    for (const directory of ['css', 'js']) {
        for (const name of git('ls-tree', '-z', '--name-only', commit + ':' + directory).toString().split('\0')) {
            if (name.endsWith('.' + directory)) files.add(directory + '/' + name);
        }
    }
    for (const name of git('ls-tree', '-z', '--name-only', commit + ':fonts').toString().split('\0')) {
        if (/\.(?:css|woff2?)$/.test(name) || name.endsWith('-OFL.txt')) files.add('fonts/' + name);
    }
    for (const file of ['index.html', 'data.js', 'js/c2runtime.js', 'js/main.js',
        'js/eb14e23ad0e87289c77974272595d71e7b61790f.js', 'images/tilemap.png',
        'appmanifest.json', 'sw.js', 'offline.appcache']) files.add(file);
    return [...files];
}

function referenceManifest(commit) {
    assert.match(commit, /^[a-f0-9]{40}$/);
    assert.equal(git('rev-parse', commit + '^{commit}').toString().trim(), commit);
    function fileCheck(pathname, file) {
        assert.ok(/^[a-z\d][a-z\d ._/-]*$/i.test(file) && path.posix.normalize(file) === file);
        const expectedMime = contentTypes[path.extname(file).slice(1)].source;
        return { pathname, kind: 'file', expectedStatus: 200, expectedMime,
            expectedSha256: sha256(git('show', commit + ':' + file)) };
    }
    const version = { pathname: '/version.json', kind: 'version', expectedStatus: 200,
        expectedMime: '^application/json$', expectedSha256: sha256(JSON.stringify({ commit }) + '\n') };
    const checks = [version, fileCheck('/', 'index.html')];
    for (const file of gameFiles(commit)) checks.push(fileCheck('/' + file, file));
    checks.push({ ...fileCheck('/missing-preview-static-file.png', '404.html'), kind: 'missing', expectedStatus: 404 });
    checks.push(version);
    assert.ok(checks.length >= 152, 'The original release inventory is incomplete');
    return { schemaVersion: 1, commit, checks };
}

module.exports = { contentTypes, gameFiles, productionReference, referenceManifest, sha256 };
if (require.main === module) console.log(JSON.stringify(referenceManifest(process.argv[2]), null, 2));
