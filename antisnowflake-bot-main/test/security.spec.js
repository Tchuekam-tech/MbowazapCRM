const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { isPublicAddress, isPublicHttpUrl } = require('../lib/netGuard');
const { getSafeUrlInfo, getLinkPreview } = require('../lib/safeLinkPreview');
const { ownerAlertJid } = require('../lib/ownerAlerts');
const { isStopRequested, isHumanRequested } = require('../lib/securityManager');
const { startHealthCheckServer, authorizeDashboard } = require('../lib/healthCheck');

test('only public unicast addresses pass', () => {
    for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '192.168.1.1', '100.100.100.200',
        '224.0.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:7f00:1', '::ffff:a9fe:a9fe',
        '64:ff9b::a9fe:a9fe', '2002:7f00:1::', '::7f00:1', 'example.com']) {
        assert.equal(isPublicAddress(ip), false, ip);
    }
    for (const ip of ['8.8.8.8', '2606:4700:4700::1111', '::ffff:808:808', '64:ff9b::808:808']) {
        assert.equal(isPublicAddress(ip), true, ip);
    }
});

test('a name resolving to a private address is not public', async () => {
    const lookup = async () => [{ address: '8.8.8.8' }, { address: '127.0.0.1' }];
    assert.equal(await isPublicHttpUrl('https://sneaky.test/', lookup), false);
    assert.equal(await isPublicHttpUrl('file:///etc/passwd'), false);
});

test('link previews never fetch private addresses', async () => {
    const fetched = [];
    const deps = {
        isPublic: async (url) => !url.includes('internal'),
        getLinkPreview: async (url) => {
            fetched.push(url);
            return { url, title: 'Shop', description: 'd', images: ['http://internal/secret.png'] };
        },
        fetchThumbnail: async (url) => {
            fetched.push(url);
            return Buffer.from('x');
        },
    };
    assert.equal(await getSafeUrlInfo('http://internal/admin', deps), undefined);
    assert.deepEqual(fetched, []);
    const preview = await getSafeUrlInfo('shop.example', deps);
    assert.equal(preview.title, 'Shop');
    assert.equal(preview['matched-text'], 'shop.example');
    assert.equal(preview.jpegThumbnail, undefined);
    assert.deepEqual(fetched, ['https://shop.example']);
});

test('a hostile page cannot keep the gateway busy, and a normal one still previews', async () => {
    const options = { timeout: 1000, handleRedirects: (from, to) => new URL(from).hostname === new URL(to).hostname };
    const page = (html, init = {}) => async () =>
        new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' }, ...init });
    const head = '<html><head><title>Boutique &amp; Co</title><meta property="og:description" content="Mode à Douala">'
        + '<meta property="og:image" content="https://shop.test/a.jpg"></head><body>';

    const normal = await getLinkPreview('https://shop.test/', { ...options, fetchImpl: page(head + '<p>Salut</p>') });
    assert.equal(normal.title, 'Boutique & Co');
    assert.equal(normal.description, 'Mode à Douala');
    assert.deepEqual(normal.images, ['https://shop.test/a.jpg']);

    const started = Date.now();
    const nested = await getLinkPreview('https://evil.test/', { ...options, fetchImpl: page(head + '<div>'.repeat(60000)) });
    assert.equal(nested.title, 'Boutique & Co');
    await getLinkPreview('https://evil.test/', { ...options, fetchImpl: page('<meta '.repeat(200000)) });
    assert.ok(Date.now() - started < 1500, 'parsing stays quick');

    // An endless page: only the start is read.
    let pulled = 0;
    const endless = async () => new Response(new ReadableStream({
        pull(c) { pulled += 1; c.enqueue(Buffer.from(pulled === 1 ? head : ' '.repeat(65536))); },
    }), { headers: { 'content-type': 'text/html' } });
    assert.equal((await getLinkPreview('https://evil.test/', { ...options, fetchImpl: endless })).title, 'Boutique & Co');
    assert.ok(pulled < 40, `read ${pulled} chunks`);

    // Redirects stay on the host that was checked.
    const visited = [];
    const redirecting = (to) => async (url) => {
        visited.push(String(url));
        return visited.length === 1
            ? new Response(null, { status: 302, headers: { location: to } })
            : page(head)();
    };
    await assert.rejects(getLinkPreview('https://shop.test/', { ...options, fetchImpl: redirecting('http://10.0.0.1/') }), /another host/);
    assert.deepEqual(visited, ['https://shop.test/']);
    visited.length = 0;
    assert.equal((await getLinkPreview('https://shop.test/', { ...options, fetchImpl: redirecting('/fr') })).title, 'Boutique & Co');
    assert.deepEqual(visited, ['https://shop.test/', 'https://shop.test/fr']);
});

function req(headers = {}, remoteAddress = '127.0.0.1') {
    return { headers: { host: 'localhost:8080', ...headers }, socket: { remoteAddress } };
}

test('without DASHBOARD_TOKEN only a direct local caller is allowed', () => {
    assert.equal(authorizeDashboard(req(), {}), true);
    assert.equal(authorizeDashboard(req({ origin: 'http://localhost:8080', 'sec-fetch-site': 'same-origin' }), {}), true);
    // Another website in the operator's browser, including via DNS rebinding.
    assert.equal(authorizeDashboard(req({ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }), {}), false);
    assert.equal(authorizeDashboard(req({ host: 'evil.example:8080' }), {}), false);
    // Through a reverse proxy, or from the network.
    assert.equal(authorizeDashboard(req({ 'x-forwarded-for': '1.2.3.4' }), {}), false);
    assert.equal(authorizeDashboard(req({}, '203.0.113.9'), {}), false);
});

test('with DASHBOARD_TOKEN the token is required, wherever the caller is', () => {
    const env = { DASHBOARD_TOKEN: 's3cret-token' };
    assert.equal(authorizeDashboard(req(), env), false);
    assert.equal(authorizeDashboard(req({ 'x-dashboard-token': 'wrong' }), env), false);
    assert.equal(authorizeDashboard(req({ 'x-dashboard-token': 's3cret-token' }, '203.0.113.9'), env), true);
    assert.equal(authorizeDashboard(req({ authorization: 'Bearer s3cret-token' }, '203.0.113.9'), env), true);
});

test('dashboard routes answer 401 without the token and 403 in CRM mode', async (t) => {
    const saved = { token: process.env.DASHBOARD_TOKEN, secret: process.env.MBOWAZAP_SECRET };
    process.env.DASHBOARD_TOKEN = 's3cret-token';
    delete process.env.MBOWAZAP_SECRET;
    const server = startHealthCheckServer(0, '127.0.0.1');
    t.after(() => {
        server.close();
        for (const [key, value] of [['DASHBOARD_TOKEN', saved.token], ['MBOWAZAP_SECRET', saved.secret]]) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
    await new Promise((resolve) => server.once('listening', resolve));
    const status = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
        http.request({ port: server.address().port, path, method, headers }, (res) => {
            res.resume();
            resolve(res.statusCode);
        }).on('error', reject).end();
    });

    assert.equal(await status('/api/status?number=237600000000'), 401);
    assert.equal(await status('/api/send', {}, 'POST'), 401);
    assert.equal(await status('/api/status?number=237600000000', { 'x-dashboard-token': 's3cret-token' }), 200);

    // Too short to sign bridge requests, but still a CRM deployment.
    process.env.MBOWAZAP_SECRET = 'short';
    assert.equal(await status('/api/send', { 'x-dashboard-token': 's3cret-token' }, 'POST'), 403);
});

test('owner alerts never leave the business that owns the session', () => {
    const sock = { user: { id: '237611111111:7@s.whatsapp.net' } };
    const settings = { ownerNumber: '+237 600 000 000' };
    assert.equal(ownerAlertJid(sock, settings, {}), '237600000000@s.whatsapp.net');
    assert.equal(ownerAlertJid(sock, { ownerNumber: '' }, {}), '237611111111@s.whatsapp.net');
    assert.equal(ownerAlertJid(sock, settings, { MBOWAZAP_SECRET: 'x' }), '237611111111@s.whatsapp.net');
    assert.equal(ownerAlertJid({}, { ownerNumber: '' }, {}), null);
});

test('text to speech splits long text and joins the audio', async (t) => {
    const tts = require('../commands/tts');
    const words = Array(60).fill('bonjour').join(' ');
    const parts = tts.splitText(words);
    assert.ok(parts.length > 1 && parts.every((p) => p.length <= 100));
    assert.equal(parts.join(' '), words);
    assert.ok(tts.splitText('x'.repeat(250)).every((p) => p.length <= 100));

    const realFetch = global.fetch;
    t.after(() => { global.fetch = realFetch; });
    global.fetch = async () => new Response('mp3');
    const sent = [];
    await tts({ sendMessage: async (_jid, content) => sent.push(content) }, 'chat', words, undefined, 'fr');
    assert.equal(sent[0].audio.toString(), 'mp3'.repeat(parts.length));
});

test('a request to stop is understood with its accents and apostrophes', () => {
    for (const text of ['STOP', 'Arrêt', 'Désinscrire.', "Merci de ne plus m'écrire", 'Arrêtez de m’écrire !',
        'arrete de mecrire', 'Je ne suis pas intéressé', 'Supprimez mon numéro svp']) {
        assert.equal(isStopRequested(text), true, text);
    }
    for (const text of ['Le bus ne stoppe pas ici', 'Écrivez-moi demain', 'Je suis très intéressé', '']) {
        assert.equal(isStopRequested(text), false, text);
    }
});

test('ordinary sentences do not hand the conversation to a human', () => {
    for (const text of ['Une table pour 4 personnes ce soir', 'Il n’y a personne au magasin ?',
        'Combien pour une personne ?', 'Pouvez-vous me conseiller un produit ?', 'Je veux un tee-shirt personnalisé']) {
        assert.equal(isHumanRequested(text), false, text);
    }
    for (const text of ['Je veux parler à quelqu’un', "parler a quelqu'un", 'Parler à une vraie personne', 'agent',
        'Un conseiller svp', 'Passez-moi le responsable', 'Humain !', 'M. Tchuekam est là ?', 'Loïc ?']) {
        assert.equal(isHumanRequested(text), true, text);
    }
});
