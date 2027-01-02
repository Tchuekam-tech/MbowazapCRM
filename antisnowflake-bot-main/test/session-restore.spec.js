const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { restoreSessionCreds, backupSessionCreds } = require('../lib/sessionManager');

const GOOD = JSON.stringify({ account: { details: 'x' }, me: { id: '237600000001:1@s.whatsapp.net' } });

function session(files) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-'));
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
    return { dir, read: (name) => fs.readFileSync(path.join(dir, name), 'utf8') };
}

test('a truncated creds.json is healed from its backup instead of losing the session', () => {
    for (const broken of ['', GOOD.slice(0, 20), '{}']) {
        const s = session({ 'creds.json': broken, 'creds.json.bak': GOOD });
        assert.equal(restoreSessionCreds(s.dir), 'restored');
        assert.equal(s.read('creds.json'), GOOD);
    }
    assert.equal(restoreSessionCreds(session({ 'creds.json.bak': GOOD }).dir), 'restored');
    assert.equal(restoreSessionCreds(session({ 'creds.json': GOOD, 'creds.json.bak': 'junk' }).dir), 'ok');
    assert.equal(restoreSessionCreds(session({ 'creds.json': 'junk', 'creds.json.bak': '' }).dir), 'corrupt');
    assert.equal(restoreSessionCreds(session({}).dir), 'missing');
});

test('a half-written creds.json never replaces the good backup', () => {
    const s = session({ 'creds.json': GOOD.slice(0, 30), 'creds.json.bak': GOOD });
    assert.equal(backupSessionCreds(s.dir), false);
    assert.equal(s.read('creds.json.bak'), GOOD);
    fs.writeFileSync(path.join(s.dir, 'creds.json'), GOOD.replace('x', 'y'));
    assert.equal(backupSessionCreds(s.dir), true);
    assert.match(s.read('creds.json.bak'), /y/);
    assert.deepEqual(fs.readdirSync(s.dir).sort(), ['creds.json', 'creds.json.bak']);
});

test('boot heals a session before it may delete the folder', () => {
    const src = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8');
    const boot = src.slice(src.indexOf("console.log(chalk.red(`[boot] Removing corrupted session folder") - 4000);
    assert.ok(boot.indexOf('restoreSessionCreds(folderPath)') > 0);
    assert.ok(boot.indexOf('restoreSessionCreds(folderPath)') < boot.indexOf('fs.rmSync(folderPath'));
});
