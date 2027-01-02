/**
 * MboWazap bridge — runtime state shared by the bridge server, the event
 * mirror and Davila.
 *
 *  - crm-sent ids: message ids wacrm asked us to send, so their echo on
 *    messages.upsert is recognised (wacrm already stored those rows).
 *  - pairing refs: which wacrm pairing attempt a session belongs to, so the
 *    connection event can tell wacrm which account just got paired.
 *  - Davila switch per paired number, and per-contact Davila pauses
 *    (human takeover from the wacrm inbox). Both persisted under
 *    data/bridge/ — kept apart from data/config/, which the legacy
 *    /api/config endpoint overwrites wholesale.
 */

const fs = require('fs');
const path = require('path');
const { SESSION_PATTERN, CONTACT_PATTERN } = require('./protocol');

const DEFAULT_BASE_DIR = path.join(__dirname, '../../data/bridge');
const CRM_SENT_TTL_MS = 10 * 60 * 1000;
const PAIRING_STATUS_TTL_MS = 10 * 60 * 1000;
/** 9999-12-31T23:59:59Z — "paused until turned back on". */
const PAUSE_FOREVER = 253402300799000;

let atomicCounter = 0;

function writeJsonAtomic(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${++atomicCounter}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
}

function readJson(file, fallback) {
    try {
        if (!fs.existsSync(file)) return fallback;
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
        console.error(`[bridge] Failed to read ${file}:`, err.message);
        return fallback;
    }
}

/** The user part of a JID ("2376...:12@s.whatsapp.net" → "2376..."). */
function contactKeyFromJid(jid) {
    return String(jid || '').split('@')[0].split(':')[0];
}

function createBridgeState({
    baseDir = DEFAULT_BASE_DIR,
    now = () => Date.now(),
    getAllSockets = () => require('../sessionManager').getAllSockets(),
} = {}) {
    const sessionsDir = path.join(baseDir, 'sessions');
    const pausesFile = path.join(baseDir, 'pauses.json');
    const lidMapFile = path.join(baseDir, 'lid-map.json');
    const MAX_LID_MAPPINGS = 20000;

    const crmSentIds = new Map(); // messageId -> expiresAt
    const pairingRefsFile = path.join(baseDir, 'pairing-refs.json');
    const pairingRefs = new Map(Object.entries(readJson(pairingRefsFile, {}))); // survives restart
    const pairingStatuses = new Map(); // pairingRef -> { state, session, me, reason, updatedAt, expiresAt }
    const davilaCache = new Map(); // session -> boolean
    let pauses = null; // "session:contact" or legacy "contact" -> pausedUntil (ms); loaded lazily
    let lidMaps = null; // { bySession: Map<session, { lidToPhone, phoneToLid }>, legacy: { lidToPhone, phoneToLid } }

    function cleanDigits(value) {
        return String(value || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
    }

    function normalizeOptionalSession(session) {
        if (session === null || session === undefined || session === '') return null;
        const s = String(session).trim();
        if (!SESSION_PATTERN.test(s)) throw new Error(`Invalid session key: ${session}`);
        return s;
    }

    function trySessionDigits(value) {
        if (!value) return null;
        const digits = cleanDigits(value);
        return SESSION_PATTERN.test(digits) ? digits : null;
    }

    function emptyPairMap() {
        return { lidToPhone: new Map(), phoneToLid: new Map() };
    }

    function populatePairMap(target, obj) {
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
        for (const [lid, phone] of Object.entries(obj)) {
            if (CONTACT_PATTERN.test(lid) && SESSION_PATTERN.test(phone) && lid !== phone) {
                target.lidToPhone.set(lid, phone);
                target.phoneToLid.set(phone, lid);
            }
        }
    }

    function loadLidMaps() {
        if (!lidMaps) {
            const saved = readJson(lidMapFile, {});
            lidMaps = { bySession: new Map(), legacy: emptyPairMap() };
            if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
                if (saved._v === 2 && saved.bySession && typeof saved.bySession === 'object') {
                    for (const [sess, entries] of Object.entries(saved.bySession)) {
                        if (!SESSION_PATTERN.test(sess)) continue;
                        const pair = emptyPairMap();
                        populatePairMap(pair, entries);
                        if (pair.lidToPhone.size > 0) lidMaps.bySession.set(sess, pair);
                    }
                    populatePairMap(lidMaps.legacy, saved.legacy);
                } else {
                    // Backward-compatible flat format: { lid: phone }
                    populatePairMap(lidMaps.legacy, saved);
                }
            }
        }
        return lidMaps;
    }

    function persistLidMaps(maps) {
        const bySessionObj = {};
        for (const [sess, pair] of maps.bySession) {
            if (pair.lidToPhone.size > 0) {
                bySessionObj[sess] = Object.fromEntries(pair.lidToPhone);
            }
        }
        writeJsonAtomic(lidMapFile, {
            _v: 2,
            bySession: bySessionObj,
            legacy: Object.fromEntries(maps.legacy.lidToPhone),
        });
    }

    function isNonDirectJid(value) {
        return typeof value === 'string' && /@(g\.us|broadcast|newsletter)$/i.test(value);
    }

    function registerLidPhoneMapping(lidOrJid, phoneOrJid, { selfPhone, selfLid, session } = {}) {
        if (!lidOrJid || !phoneOrJid) return false;
        if (isNonDirectJid(lidOrJid) || isNonDirectJid(phoneOrJid)) return false;
        if (typeof phoneOrJid === 'string' && phoneOrJid.endsWith('@lid')) return false;

        const lid = cleanDigits(lidOrJid);
        const phone = cleanDigits(phoneOrJid);
        if (!CONTACT_PATTERN.test(lid) || !SESSION_PATTERN.test(phone)) return false;

        const cleanSelfPhone = selfPhone ? cleanDigits(selfPhone) : '';
        const cleanSelfLid = selfLid ? cleanDigits(selfLid) : '';
        if (lid === phone) return false;
        if (cleanSelfPhone && phone === cleanSelfPhone) return false;
        if (cleanSelfLid && lid === cleanSelfLid) return false;

        const scope = trySessionDigits(session) || trySessionDigits(selfPhone);
        const maps = loadLidMaps();
        let target;
        if (scope) {
            target = maps.bySession.get(scope);
            if (!target) {
                target = emptyPairMap();
                maps.bySession.set(scope, target);
            }
        } else {
            target = maps.legacy;
        }

        if (target.lidToPhone.get(lid) === phone && target.phoneToLid.get(phone) === lid) {
            return false;
        }

        const prevPhone = target.lidToPhone.get(lid);
        if (prevPhone && prevPhone !== phone) {
            target.phoneToLid.delete(prevPhone);
        }
        const prevLid = target.phoneToLid.get(phone);
        if (prevLid && prevLid !== lid) {
            target.lidToPhone.delete(prevLid);
        }

        // Refresh insertion order on update
        target.lidToPhone.delete(lid);
        target.lidToPhone.set(lid, phone);
        target.phoneToLid.set(phone, lid);

        while (target.lidToPhone.size > MAX_LID_MAPPINGS) {
            const oldestLid = target.lidToPhone.keys().next().value;
            if (oldestLid === undefined) break;
            const oldestPhone = target.lidToPhone.get(oldestLid);
            target.lidToPhone.delete(oldestLid);
            if (oldestPhone && target.phoneToLid.get(oldestPhone) === oldestLid) {
                target.phoneToLid.delete(oldestPhone);
            }
        }

        persistLidMaps(maps);
        return true;
    }

    function getPhoneForLid(lidOrJid, session = null) {
        if (!lidOrJid || isNonDirectJid(lidOrJid)) return null;
        const lid = cleanDigits(lidOrJid);
        if (!lid) return null;
        const maps = loadLidMaps();
        const scope = trySessionDigits(session);
        if (scope) {
            const scoped = maps.bySession.get(scope)?.lidToPhone.get(lid);
            if (scoped) return scoped;
            return maps.legacy.lidToPhone.get(lid) || null;
        }
        const fromLegacy = maps.legacy.lidToPhone.get(lid);
        if (fromLegacy) return fromLegacy;
        for (const pair of maps.bySession.values()) {
            const found = pair.lidToPhone.get(lid);
            if (found) return found;
        }
        return null;
    }

    function getLidForPhone(phoneOrJid, session = null) {
        if (!phoneOrJid || isNonDirectJid(phoneOrJid)) return null;
        const phone = cleanDigits(phoneOrJid);
        if (!phone) return null;
        const maps = loadLidMaps();
        const scope = trySessionDigits(session);
        if (scope) {
            const scoped = maps.bySession.get(scope)?.phoneToLid.get(phone);
            if (scoped) return scoped;
            return maps.legacy.phoneToLid.get(phone) || null;
        }
        const fromLegacy = maps.legacy.phoneToLid.get(phone);
        if (fromLegacy) return fromLegacy;
        for (const pair of maps.bySession.values()) {
            const found = pair.phoneToLid.get(phone);
            if (found) return found;
        }
        return null;
    }

    function resolvePreferredJid(jid, session = null) {
        if (typeof jid === 'string' && jid.endsWith('@lid')) {
            const phone = getPhoneForLid(jid, session);
            if (phone) return `${phone}@s.whatsapp.net`;
        }
        return jid;
    }

    function contactAliases(contact, session = null) {
        const key = String(contact || '').trim();
        if (!key) return [];
        const aliases = new Set([key]);
        const phone = getPhoneForLid(key, session);
        if (phone) aliases.add(phone);
        const lid = getLidForPhone(key, session);
        if (lid) aliases.add(lid);
        return Array.from(aliases);
    }

    function markCrmSent(messageId) {
        const t = now();
        for (const [id, expiresAt] of crmSentIds) {
            if (expiresAt <= t) {
                crmSentIds.delete(id);
            }
        }
        crmSentIds.set(messageId, t + CRM_SENT_TTL_MS);
    }

    function wasSentByCrm(messageId) {
        const expiresAt = crmSentIds.get(messageId);
        return expiresAt !== undefined && expiresAt > now();
    }

    function setPairingRef(sessionKey, ref) {
        pairingRefs.set(sessionKey, { ref, at: now() });
        writeJsonAtomic(pairingRefsFile, Object.fromEntries(pairingRefs));
    }

    function getPairingLease(sessionKey) {
        return pairingRefs.get(sessionKey) || null;
    }

    function getPairingRef(sessionKey) {
        return pairingRefs.get(sessionKey)?.ref || null;
    }

    /** Re-key a pairing ref, e.g. temp_qr → the number that scanned the QR. */
    function movePairingRef(fromKey, toKey) {
        const entry = pairingRefs.get(fromKey);
        if (!entry) return;
        pairingRefs.delete(fromKey);
        pairingRefs.set(toKey, entry);
        writeJsonAtomic(pairingRefsFile, Object.fromEntries(pairingRefs));
    }

    function clearPairingRef(sessionKey) {
        pairingRefs.delete(sessionKey);
        writeJsonAtomic(pairingRefsFile, Object.fromEntries(pairingRefs));
    }

    function findPairingLeaseByRef(ref) {
        if (!ref) return null;
        for (const [session, entry] of pairingRefs) {
            if (entry?.ref === ref) return { session, ref: entry.ref, at: entry.at };
        }
        return null;
    }

    function recordPairingStatus(ref, patch) {
        if (!ref) return;
        const t = now();
        for (const [k, v] of pairingStatuses) {
            if (v.expiresAt <= t) pairingStatuses.delete(k);
        }
        const prev = pairingStatuses.get(ref) || {};
        pairingStatuses.set(ref, {
            ...prev,
            ...patch,
            pairingRef: ref,
            updatedAt: t,
            expiresAt: t + PAIRING_STATUS_TTL_MS,
        });
    }

    function getPairingStatus(ref) {
        if (!ref) return null;
        const entry = pairingStatuses.get(ref);
        if (!entry) return null;
        if (entry.expiresAt <= now()) {
            pairingStatuses.delete(ref);
            return null;
        }
        const { expiresAt: _ignored, ...publicStatus } = entry;
        return publicStatus;
    }

    function clearPairingStatus(ref) {
        if (ref) pairingStatuses.delete(ref);
    }

    function sessionFile(session) {
        if (!SESSION_PATTERN.test(session)) throw new Error(`Invalid session key: ${session}`);
        return path.join(sessionsDir, `${session}.json`);
    }

    /**
     * Davila sells the platform owner's own packs. Beside wacrm, a number that
     * is not the owner's stays quiet until wacrm turns Davila on for it.
     */
    function davilaByDefault(session) {
        if (!isCrmMode()) return true;
        return session === ownerSession();
    }

    function isCrmMode() {
        return Boolean(
            String(process.env.MBOWAZAP_SECRET || process.env.MBOWAZAP_SHARED_SECRET || '').trim()
        );
    }

    function ownerSession() {
        return String(process.env.OWNER_NUMBER || '').replace(/[^0-9]/g, '');
    }

    /** wacrm's stored choice, else the default above. */
    function isDavilaEnabled(session) {
        if (!SESSION_PATTERN.test(String(session))) return true;
        if (!davilaCache.has(session)) {
            const settings = readJson(sessionFile(session), {});
            davilaCache.set(
                session,
                typeof settings.davila === 'boolean' ? settings.davila : davilaByDefault(session)
            );
        }
        return davilaCache.get(session);
    }

    function setDavilaEnabled(session, enabled) {
        const file = sessionFile(session);
        const settings = readJson(file, {});
        writeJsonAtomic(file, { ...settings, davila: enabled, updatedAt: now() });
        davilaCache.set(session, enabled);
    }

    function sessionKeyForSocket(sock) {
        for (const [key, candidate] of getAllSockets()) {
            if (candidate === sock) return key;
        }
        return null;
    }

    function isDavilaEnabledForSocket(sock) {
        const session = sessionKeyForSocket(sock);
        return session ? isDavilaEnabled(session) : true;
    }

    /**
     * May the chat-command bot (.menu, .sudo, .update, group notices, call
     * rejection…) act on this session?
     *
     * Its settings and its owner/sudo rights are shared by the whole process, so
     * behind a CRM it runs only for the operator: OWNER_NUMBER, or a number the
     * CRM gave to Davila. A customer's own number is a plain inbox there — their
     * phone must not count as "owner", and nobody writing to them should reach a
     * bot they never asked for. Standalone, every session is the operator's.
     */
    function isChatBotEnabledForSocket(sock) {
        if (!isCrmMode()) return true;
        const session = sessionKeyForSocket(sock);
        if (!session) return false;
        return session === ownerSession() || isDavilaEnabled(session);
    }

    // "session:contact" (or unscoped "contact") -> Set of { abort, stopPresence, cancelled: boolean }.
    // Two messages close together start two runs for one contact, so each run
    // keeps its own entry and removes only that one when it finishes.
    const activeDavilaRuns = new Map();

    function scopedKey(contact, session = null) {
        const s = trySessionDigits(session);
        return s ? `${s}:${contact}` : String(contact);
    }

    function registerActiveDavilaRun(contact, handle, session = null) {
        const key = scopedKey(contact, session);
        let runs = activeDavilaRuns.get(key);
        if (!runs) {
            runs = new Set();
            activeDavilaRuns.set(key, runs);
        }
        runs.add(handle);
    }

    /** Without `handle`, forgets every run for the contact (scoped when session is provided). */
    function unregisterActiveDavilaRun(contact, handle, session = null) {
        const key = scopedKey(contact, session);
        if (handle === undefined) {
            activeDavilaRuns.delete(key);
            return;
        }
        const runs = activeDavilaRuns.get(key);
        if (!runs) return;
        runs.delete(handle);
        if (runs.size === 0) activeDavilaRuns.delete(key);
    }

    function cancelRunsAtKey(key, reason) {
        const runs = activeDavilaRuns.get(key);
        if (!runs) return false;
        activeDavilaRuns.delete(key);
        let cancelledAny = false;
        for (const handle of runs) {
            cancelledAny = true;
            handle.cancelled = true;
            if (typeof handle.abort === 'function') {
                try { handle.abort(new Error(`Cancelled: ${reason}`)); } catch (_) {}
            }
            if (typeof handle.stopPresence === 'function') {
                try { handle.stopPresence(); } catch (_) {}
            }
        }
        return cancelledAny;
    }

    function cancelActiveDavilaRun(contact, reason = 'human_takeover', session = null) {
        const s = trySessionDigits(session);
        let cancelledAny = false;
        for (const alias of contactAliases(contact, s)) {
            if (s) {
                if (cancelRunsAtKey(`${s}:${alias}`, reason)) cancelledAny = true;
                if (cancelRunsAtKey(alias, reason)) cancelledAny = true;
            } else {
                if (cancelRunsAtKey(alias, reason)) cancelledAny = true;
                const suffix = `:${alias}`;
                for (const key of Array.from(activeDavilaRuns.keys())) {
                    if (key.endsWith(suffix)) {
                        if (cancelRunsAtKey(key, reason)) cancelledAny = true;
                    }
                }
            }
        }
        return cancelledAny;
    }

    function loadPauses() {
        if (!pauses) pauses = new Map(Object.entries(readJson(pausesFile, {})));
        return pauses;
    }

    /** `until` is a ms timestamp, PAUSE_FOREVER, or null to resume Davila. */
    function setContactPause(contact, until, session = null) {
        if (!CONTACT_PATTERN.test(contact)) throw new Error(`Invalid contact key: ${contact}`);
        const s = normalizeOptionalSession(session);
        const map = loadPauses();
        const t = now();
        for (const [key, pausedUntil] of map) {
            if (pausedUntil <= t) map.delete(key);
        }
        if (until === null || until <= t) {
            for (const alias of contactAliases(contact, s)) {
                if (s) {
                    map.delete(`${s}:${alias}`);
                } else {
                    map.delete(alias);
                    const suffix = `:${alias}`;
                    for (const key of Array.from(map.keys())) {
                        if (key.endsWith(suffix)) map.delete(key);
                    }
                }
            }
        } else {
            map.set(s ? `${s}:${contact}` : contact, until);
            cancelActiveDavilaRun(contact, 'contact_paused', s);
        }
        writeJsonAtomic(pausesFile, Object.fromEntries(map));
    }

    function getContactPause(contact, session = null) {
        const map = loadPauses();
        const t = now();
        const s = trySessionDigits(session);
        let maxUntil = null;
        const consider = (until) => {
            if (until !== undefined && until > t && (maxUntil === null || until > maxUntil)) {
                maxUntil = until;
            }
        };
        for (const alias of contactAliases(contact, s)) {
            if (s) {
                consider(map.get(`${s}:${alias}`));
                // Respect legacy unscoped pauses without leaking across other sessions
                consider(map.get(alias));
            } else {
                consider(map.get(alias));
                const suffix = `:${alias}`;
                for (const [key, until] of map) {
                    if (key.endsWith(suffix)) consider(until);
                }
            }
        }
        return maxUntil;
    }

    function isContactPaused(contact, session = null) {
        return getContactPause(contact, session) !== null;
    }

    return {
        markCrmSent,
        wasSentByCrm,
        setPairingRef,
        getPairingRef,
        getPairingLease,
        movePairingRef,
        clearPairingRef,
        findPairingLeaseByRef,
        recordPairingStatus,
        getPairingStatus,
        clearPairingStatus,
        isDavilaEnabled,
        setDavilaEnabled,
        sessionKeyForSocket,
        isDavilaEnabledForSocket,
        isChatBotEnabledForSocket,
        setContactPause,
        getContactPause,
        isContactPaused,
        registerActiveDavilaRun,
        unregisterActiveDavilaRun,
        cancelActiveDavilaRun,
        registerLidPhoneMapping,
        getPhoneForLid,
        getLidForPhone,
        resolvePreferredJid,
        contactAliases,
    };
}

const defaultState = createBridgeState();

module.exports = {
    PAUSE_FOREVER,
    contactKeyFromJid,
    createBridgeState,
    ...defaultState,
};
