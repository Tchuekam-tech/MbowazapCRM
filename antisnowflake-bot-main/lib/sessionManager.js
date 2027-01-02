const fs = require('fs');
const path = require('path');

const activeSockets = new Map();
const SESSIONS_ROOT = path.join(__dirname, '../data/sessions');

function normalizeSessionKey(phoneNumber) {
    const raw = String(phoneNumber || '').trim();
    const digits = raw.replace(/[^0-9]/g, '');
    return digits || raw;
}

/**
 * Get socket instance for a business number
 * @param {string} phoneNumber Business phone number
 * @returns {object|undefined} Baileys socket instance
 */
function getSocket(phoneNumber) {
    return activeSockets.get(normalizeSessionKey(phoneNumber));
}

/**
 * Set active socket instance for a business number
 * @param {string} phoneNumber Business phone number
 * @param {object} sock Baileys socket instance
 */
function setSocket(phoneNumber, sock) {
    activeSockets.set(normalizeSessionKey(phoneNumber), sock);
}

/**
 * Remove socket instance for a business number
 * @param {string} phoneNumber Business phone number
 */
function deleteSocket(phoneNumber) {
    const key = normalizeSessionKey(phoneNumber);
    activeSockets.delete(key);
    for (const [client, cached] of clientSocketCache.entries()) {
        if (cached.biz === key) {
            clientSocketCache.delete(client);
        }
    }
}

/**
 * Get all active business numbers and sockets
 * @returns {Array<[string, object]>}
 */
function getAllSockets() {
    return Array.from(activeSockets.entries());
}

/**
 * Whether the socket's WebSocket is open. Baileys' WebSocketClient exposes
 * `isOpen` (it has no `readyState` of its own — the raw ws does); fall back
 * to `readyState` for any other client implementation.
 */
function isSocketOpen(sock) {
    const ws = sock?.ws;
    if (!ws) return false;
    if (typeof ws.isOpen === 'boolean') return ws.isOpen;
    return ws.readyState === 1;
}

/**
 * Whether these Baileys credentials belong to a linked companion device.
 * `creds.registered` alone is not enough: Baileys only sets it in the
 * pairing-code flow, so a QR-linked device keeps `registered: false`
 * forever. Both flows store the signed device identity (`creds.account`)
 * when WhatsApp confirms the link (pair-success).
 */
function isLinkedCreds(creds) {
    return Boolean(creds?.registered || creds?.account);
}

/** Whether the socket belongs to a linked device (see isLinkedCreds). */
function isLinked(sock) {
    return isLinkedCreds(sock?.authState?.creds);
}

/** Whether linked credentials exist on disk for `phoneNumber` (corrupt files count as unlinked). */
function isLinkedOnDisk(phoneNumber, sessionsRoot = SESSIONS_ROOT) {
    const key = normalizeSessionKey(phoneNumber);
    if (!key) return false;
    const credsPath = path.join(sessionsRoot, key, 'creds.json');
    if (!fs.existsSync(credsPath)) return false;
    try {
        return isLinkedCreds(JSON.parse(fs.readFileSync(credsPath, 'utf8')));
    } catch (_) {
        return false;
    }
}

/** Parsed creds.json content Baileys can start from (rejects empty/truncated files). */
function isUsableCredsFile(file) {
    try {
        const creds = JSON.parse(fs.readFileSync(file, 'utf8'));
        return Boolean(creds && typeof creds === 'object' && (creds.registered || creds.account || creds.noiseKey));
    } catch (_) {
        return false;
    }
}

/**
 * Heals a session folder whose creds.json was lost or truncated by a crash.
 * Never deletes anything: 'ok' | 'restored' (from creds.json.bak) |
 * 'corrupt' (no usable copy) | 'missing' (nothing saved yet).
 */
function restoreSessionCreds(sessionDir) {
    const main = path.join(sessionDir, 'creds.json');
    const backup = path.join(sessionDir, 'creds.json.bak');
    if (isUsableCredsFile(main)) return 'ok';
    if (isUsableCredsFile(backup)) {
        fs.copyFileSync(backup, main);
        return 'restored';
    }
    return fs.existsSync(main) ? 'corrupt' : 'missing';
}

/**
 * Keeps creds.json.bak as the last known-good copy. creds.update fires in
 * bursts, so creds.json may be half-written by another save when this runs:
 * copying it blindly would destroy the only good backup.
 */
function backupSessionCreds(sessionDir) {
    const main = path.join(sessionDir, 'creds.json');
    const backup = path.join(sessionDir, 'creds.json.bak');
    const tmp = `${backup}.${process.pid}.tmp`;
    try {
        fs.copyFileSync(main, tmp);
        if (!isUsableCredsFile(tmp)) {
            fs.rmSync(tmp, { force: true });
            return false;
        }
        fs.renameSync(tmp, backup);
        return true;
    } catch (_) {
        try { fs.rmSync(tmp, { force: true }); } catch (_) {}
        return false;
    }
}

const clientSocketCache = new Map();
const CLIENT_CACHE_TTL_MS = 15_000;

/** Whether the socket's WebSocket is closing or closed (i.e. dead, not merely still connecting). */
function isSocketClosed(sock) {
    if (!sock) return true;
    if (sock._manuallyEnded || sock._closed) return true;
    if (sock.lastConnectionUpdate?.connection === 'close') return true;
    const ws = sock.ws;
    if (!ws) return true;
    if (typeof ws.isClosed === 'boolean') return ws.isClosed || ws.isClosing === true;
    if (typeof ws.readyState === 'number') return ws.readyState > 1;
    if (ws.isOpen === false && ws.isConnecting === false) return true;
    return false;
}

/**
 * Finds which business phone number has an active TALLY_SENT session for a client,
 * and returns the corresponding socket instance.
 * 
 * @param {string} clientNumber Client phone number
 * @returns {object|null} Matching business socket instance
 */
function findSocketForClient(clientNumber) {
    const cleanClient = String(clientNumber || '').replace(/[^0-9]/g, '');
    if (!cleanClient) return null;
    const now = Date.now();

    const cached = clientSocketCache.get(cleanClient);
    if (cached && (now - cached.cachedAt) < CLIENT_CACHE_TTL_MS) {
        const sock = activeSockets.get(cached.biz);
        if (sock && isSocketOpen(sock)) return sock;
    }

    const flowRoot = path.join(__dirname, '../data/flow_sessions');
    const targetRoot = fs.existsSync(flowRoot) ? flowRoot : SESSIONS_ROOT;
    if (!fs.existsSync(targetRoot)) return null;

    const businesses = fs.readdirSync(targetRoot);
    let fallbackBiz = null;

    for (const biz of businesses) {
        const sessionPath = path.join(targetRoot, biz, `${cleanClient}.json`);
        if (fs.existsSync(sessionPath)) {
            try {
                const session = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
                if (session.state === 'TALLY_SENT' && !session.tallySubmitted) {
                    const sock = activeSockets.get(biz);
                    if (sock) {
                        clientSocketCache.set(cleanClient, { biz, cachedAt: now });
                        return sock;
                    }
                }
                fallbackBiz = biz;
            } catch (_) {}
        }
    }

    if (fallbackBiz) {
        const sock = activeSockets.get(fallbackBiz);
        if (sock) {
            clientSocketCache.set(cleanClient, { biz: fallbackBiz, cachedAt: now });
            return sock;
        }
    }

    // No conversation on record. The form is the operator's, so only their own
    // number may pick the client up: an arbitrary paired session belongs to some
    // other business, which would receive (and message) a stranger's lead.
    const ownerSock = activeSockets.get(String(process.env.OWNER_NUMBER || '').replace(/[^0-9]/g, ''));
    if (ownerSock) return ownerSock;
    const crmMode = Boolean(String(process.env.MBOWAZAP_SECRET || process.env.MBOWAZAP_SHARED_SECRET || '').trim());
    return !crmMode && activeSockets.size === 1 ? activeSockets.values().next().value : null;
}

module.exports = {
    getSocket,
    setSocket,
    deleteSocket,
    getAllSockets,
    findSocketForClient,
    normalizeSessionKey,
    isLinkedCreds,
    isLinked,
    isLinkedOnDisk,
    restoreSessionCreds,
    backupSessionCreds,
    isSocketOpen,
    isSocketClosed
};
