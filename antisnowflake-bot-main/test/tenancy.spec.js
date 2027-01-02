const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sessionManager = require('../lib/sessionManager');
const bridgeState = require('../lib/bridge/state');
const { acquireSendSlot } = require('../lib/securityManager');
const { handleMessages, handleGroupParticipantUpdate, resetAntiBanState } = require('../main');

const OWNER = '237600000900';
const TENANT = '237600000901';
const CUSTOMER = '237600000902@s.whatsapp.net';

/** The gateway as deployed next to the CRM, with two paired numbers. */
function crmGateway(t) {
    const saved = { MBOWAZAP_SECRET: process.env.MBOWAZAP_SECRET, OWNER_NUMBER: process.env.OWNER_NUMBER };
    process.env.MBOWAZAP_SECRET = 'x'.repeat(32);
    process.env.OWNER_NUMBER = OWNER;
    const prevMode = global.botModeCache;
    global.botModeCache = { isPublic: true };
    resetAntiBanState();
    const open = (number) => {
        const sent = [];
        const sock = {
            user: { id: `${number}:1@s.whatsapp.net` },
            ws: { isOpen: true },
            sent,
            sendMessage: async (jid, content) => {
                sent.push({ jid, content });
                return { key: { id: `OUT_${number}_${sent.length}`, remoteJid: jid, fromMe: true } };
            },
            sendPresenceUpdate: async () => {},
            readMessages: async () => {},
            groupMetadata: async () => ({ participants: [] }),
        };
        sessionManager.setSocket(number, sock);
        return sock;
    };
    t.after(() => {
        sessionManager.deleteSocket(OWNER);
        sessionManager.deleteSocket(TENANT);
        global.botModeCache = prevMode;
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
    return { owner: open(OWNER), tenant: open(TENANT) };
}

const update = (text, { fromMe = false, id }) => ({
    type: 'notify',
    messages: [{ key: { id, remoteJid: CUSTOMER, fromMe }, message: { conversation: text } }],
});

test('behind the CRM, a customer business number is not a chat bot', async (t) => {
    const { owner, tenant } = crmGateway(t);

    // Someone writes to the business: no bot menu from a brand they never heard of.
    await handleMessages(tenant, update('.menu', { id: 'T1' }));
    await handleMessages(tenant, update('.ping', { id: 'T2' }));
    // The business owner types an operator command on their own phone: it used to
    // count as "owner" of the whole shared gateway.
    await handleMessages(tenant, update('.mode private', { id: 'T3', fromMe: true }));
    await handleGroupParticipantUpdate(tenant, {
        id: '120363000@g.us', action: 'promote', participants: [CUSTOMER], author: CUSTOMER,
    });
    assert.equal(tenant.sent.length, 0);
    assert.equal(global.botModeCache.isPublic, true, 'a tenant must not change the shared bot mode');

    // The operator's number keeps every command.
    await handleMessages(owner, update('.ping', { id: 'O1' }));
    assert.ok(owner.sent.some((s) => /RESPONSE/.test(s.content.text || '')));
});

test('the chat bot follows Davila, and an unknown socket never gets it beside the CRM', (t) => {
    const { owner, tenant } = crmGateway(t);
    assert.equal(bridgeState.isChatBotEnabledForSocket(owner), true);
    assert.equal(bridgeState.isChatBotEnabledForSocket(tenant), false);
    assert.equal(bridgeState.isChatBotEnabledForSocket({}), false);

    const state = bridgeState.createBridgeState({
        baseDir: fs.mkdtempSync(path.join(os.tmpdir(), 'tenancy-')),
        getAllSockets: () => sessionManager.getAllSockets(),
    });
    state.setDavilaEnabled(TENANT, true);
    assert.equal(state.isChatBotEnabledForSocket(tenant), true);

    delete process.env.MBOWAZAP_SECRET;
    assert.equal(bridgeState.isChatBotEnabledForSocket(tenant), true, 'standalone: every session is the operator');
});

test('MBOWAZAP_SHARED_SECRET counts as CRM mode for the Davila default too', (t) => {
    crmGateway(t);
    delete process.env.MBOWAZAP_SECRET;
    process.env.MBOWAZAP_SHARED_SECRET = 'x'.repeat(32);
    t.after(() => delete process.env.MBOWAZAP_SHARED_SECRET);
    const state = bridgeState.createBridgeState({ baseDir: fs.mkdtempSync(path.join(os.tmpdir(), 'tenancy-')) });
    assert.equal(state.isDavilaEnabled(TENANT), false);
});

test('a Tally client nobody talked to goes to the operator, never to another business', (t) => {
    const { owner } = crmGateway(t);
    assert.equal(sessionManager.findSocketForClient('237600000999'), owner);
    sessionManager.deleteSocket(OWNER);
    assert.equal(sessionManager.findSocketForClient('237600000999'), null);
});

test('a busy number uses up its own send allowance, not everybody else\'s', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    for (let i = 0; i < 15; i++) await acquireSendSlot('busy-number');
    let sent = false;
    const sixteenth = acquireSendSlot('busy-number').then(() => { sent = true; });
    await settle();
    assert.equal(sent, false, 'the limit still protects the busy number');

    // Resolves without any time passing.
    await acquireSendSlot('quiet-number');
    assert.equal(sent, false);

    t.mock.timers.tick(4000);
    await sixteenth;
});
