const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { isBanned } = require('../lib/isBanned');
const { loadUserGroupData } = require('../lib/index');
const { startHealthCheckServer, verifyTallyRequest } = require('../lib/healthCheck');
const {
    loadContactMemory,
    saveContactMemory,
    clearContactMemoryPause,
    isValidImageBuffer,
} = require('../lib/autoReplyManager');
const { createOptOutManager } = require('../lib/securityManager');

test('isBanned initializes missing file safely and detects banned ids', (t) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-banned-'));
    t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    const nestedFile = path.join(tmpRoot, 'nested', 'banned.json');
    assert.equal(isBanned('12345@s.whatsapp.net', nestedFile), false);
    assert.equal(fs.existsSync(nestedFile), true);

    fs.writeFileSync(nestedFile, JSON.stringify(['12345@s.whatsapp.net']), 'utf8');
    assert.equal(isBanned('12345@s.whatsapp.net', nestedFile), true);
    assert.equal(isBanned('99999@s.whatsapp.net', nestedFile), false);
});

test('loadUserGroupData creates nested directories and default schema when missing', (t) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-ugdata-'));
    t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    const dataFile = path.join(tmpRoot, 'sub', 'userGroupData.json');
    const data = loadUserGroupData(dataFile);
    assert.equal(fs.existsSync(dataFile), true);
    assert.deepEqual(data.sudo, []);
    assert.equal(typeof data.antilink, 'object');
});

test('startHealthCheckServer binds dual-stack or IPv4 fallback and serves /health 200', async (t) => {
    const server = startHealthCheckServer(0);
    t.after(() => new Promise((resolve) => server.close(resolve)));

    await new Promise((resolve) => {
        if (server.listening) resolve();
        else server.once('listening', resolve);
    });

    const address = server.address();
    assert.ok(address && typeof address === 'object' && address.port > 0);
    const host = address.family === 'IPv6' ? '127.0.0.1' : address.address;

    const { statusCode, body } = await new Promise((resolve, reject) => {
        http.get(`http://${host}:${address.port}/health`, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                resolve({
                    statusCode: res.statusCode,
                    body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
                });
            });
        }).on('error', reject);
    });

    assert.equal(statusCode, 200);
    assert.equal(body.status, 'healthy');
});

test('verifyTallyRequest fails closed in CRM mode and validates HMAC-SHA256 Tally-Signature', () => {
    const rawBody = Buffer.from(JSON.stringify({ phone: '+237699999999' }), 'utf8');
    const crmEnv = { MBOWAZAP_SECRET: '0'.repeat(64) };

    // Fail closed when MBOWAZAP_SECRET is set without TALLY_SIGNING_SECRET
    const disabled = verifyTallyRequest({ headers: {} }, rawBody, crmEnv);
    assert.equal(disabled.ok, false);
    assert.equal(disabled.status, 503);

    // Enforce HMAC-SHA256 when TALLY_SIGNING_SECRET is configured
    const secret = 'tally-signing-secret-test-value';
    const signedEnv = { ...crmEnv, TALLY_SIGNING_SECRET: secret };
    assert.equal(verifyTallyRequest({ headers: {} }, rawBody, signedEnv).status, 401);
    assert.equal(
        verifyTallyRequest({ headers: { 'tally-signature': 'bad-signature' } }, rawBody, signedEnv).status,
        401
    );

    const validB64 = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
    assert.equal(
        verifyTallyRequest({ headers: { 'tally-signature': validB64 } }, rawBody, signedEnv).ok,
        true
    );
    assert.equal(
        verifyTallyRequest({ headers: { 'x-tally-secret': secret } }, rawBody, signedEnv).ok,
        true
    );
});

test('catalog images are valid JPEGs and isValidImageBuffer rejects Git LFS text pointers', () => {
    const lfsPointer = Buffer.from(
        'version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 88854\n',
        'utf8'
    );
    assert.equal(isValidImageBuffer(lfsPointer), false);

    for (const file of ['starter.jpg', 'business.jpg', 'elite.jpg']) {
        const buf = fs.readFileSync(path.join(__dirname, '..', 'catalog', file));
        assert.equal(isValidImageBuffer(buf), true, `${file} should be a valid JPEG`);
    }
});

test('contact memory and opt-out state are isolated across tenant sessions', async (t) => {
    const tmpMem = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-mem-iso-'));
    t.after(() => fs.rmSync(tmpMem, { recursive: true, force: true }));

    const contact = '237699887766@s.whatsapp.net';
    const sessionA = '237611110001';
    const sessionB = '237611110002';

    const memA = await loadContactMemory(contact, sessionA, tmpMem);
    memA.name = 'Alice Tenant A';
    memA.aiPausedUntil = Date.now() + 60_000;
    await saveContactMemory(contact, memA, sessionA, tmpMem);

    // Tenant B sees a fresh empty memory (no cross-tenant leakage)
    const memB = await loadContactMemory(contact, sessionB, tmpMem);
    assert.equal(memB.name, '');
    assert.equal(memB.aiPausedUntil, null);

    // Clearing pause on Tenant B leaves Tenant A intact; clearing Tenant A clears it
    await clearContactMemoryPause('237699887766', sessionB, tmpMem);
    assert.ok((await loadContactMemory(contact, sessionA, tmpMem)).aiPausedUntil > 0);
    await clearContactMemoryPause('237699887766', sessionA, tmpMem);
    assert.equal((await loadContactMemory(contact, sessionA, tmpMem)).aiPausedUntil, null);

    // Opt-out isolation per session (isolated temp store, no side effects on repo data/)
    const optOutMgr = createOptOutManager(path.join(tmpMem, 'optout_contacts.json'));
    const optOutContact = '237699887755@s.whatsapp.net';
    optOutMgr.registerOptOut(optOutContact, sessionA);
    assert.equal(optOutMgr.isContactOptedOut(optOutContact, sessionA), true);
    assert.equal(optOutMgr.isContactOptedOut(optOutContact, sessionB), false);

    // Persists session isolation across reload
    const reloadedOptOut = createOptOutManager(path.join(tmpMem, 'optout_contacts.json'));
    assert.equal(reloadedOptOut.isContactOptedOut(optOutContact, sessionA), true);
    assert.equal(reloadedOptOut.isContactOptedOut(optOutContact, sessionB), false);
});

test('a crafted "image" cannot hang the gateway: media types come from a fixed prefix', async () => {
    const { detectFileType } = require('../lib/fileType');
    const { uploadImage } = require('../lib/uploadImage');
    // ASF magic, then a sub-header of size 0: file-type 16 never returned.
    const asf = Buffer.alloc(200);
    Buffer.from([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9]).copy(asf);
    assert.equal(detectFileType(asf), null);
    await assert.rejects(uploadImage(asf), /not a supported image/);

    const pad = (bytes) => Buffer.concat([Buffer.from(bytes), Buffer.alloc(16)]);
    assert.equal(detectFileType(pad([0xff, 0xd8, 0xff, 0xe0])).mime, 'image/jpeg');
    assert.equal(detectFileType(pad([0x89, 0x50, 0x4e, 0x47])).ext, 'png');
    assert.equal(detectFileType(pad([...Buffer.from('RIFF1234WEBP')])).ext, 'webp');
    assert.equal(detectFileType(pad([...Buffer.from('0000ftypisom')])).ext, 'mp4');
    assert.equal(detectFileType(Buffer.from('short')), null);

    const pkg = require('../package.json');
    assert.ok(!('file-type' in pkg.dependencies), 'the vulnerable parser must not come back');
});
