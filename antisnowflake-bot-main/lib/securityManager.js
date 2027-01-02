const fs = require('fs');
const path = require('path');
const chalk = require('chalk');
const { ownerAlertJid } = require('./ownerAlerts');

// Memory-based state store (resets cleanly on bot restart)
const state = new Map();

// File persistence paths
const DATA_DIR = path.join(__dirname, '../data');
const OPTOUT_FILE = path.join(DATA_DIR, 'optout_contacts.json');
const WARMUP_FILE = path.join(DATA_DIR, 'warmup_state.json');

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
}

// ─────────────────────────────────────────────────────────────
// 1. TOKEN BUCKET PER NUMBER (Max 15 messages / minute across its chats)
// ─────────────────────────────────────────────────────────────
// WhatsApp judges each number on its own traffic, so each paired number has
// its own allowance: one busy business must not hold up everybody else.
const BUCKET_CAPACITY = 15;
const REFILL_RATE_MS = 4000; // 1 token every 4 seconds = 15 tokens / minute
const sendBuckets = new Map();

function refillTokens(bucket) {
    const now = Date.now();
    const tokensToAdd = Math.floor((now - bucket.lastRefillTime) / REFILL_RATE_MS);
    if (tokensToAdd > 0) {
        bucket.tokens = Math.min(BUCKET_CAPACITY, bucket.tokens + tokensToAdd);
        bucket.lastRefillTime += tokensToAdd * REFILL_RATE_MS;
        if (bucket.tokens === BUCKET_CAPACITY) {
            bucket.lastRefillTime = now;
        }
    }
}

/**
 * Ensures one number does not send more than 15 messages/minute.
 * Serialized per number so concurrent callers cannot all fire simultaneously after one sleep.
 */
function acquireSendSlot(session) {
    let bucket = sendBuckets.get(session);
    if (!bucket) {
        bucket = { tokens: BUCKET_CAPACITY, lastRefillTime: Date.now(), queue: Promise.resolve() };
        sendBuckets.set(session, bucket);
    }
    const next = bucket.queue.then(async () => {
        refillTokens(bucket);
        if (bucket.tokens > 0) {
            bucket.tokens--;
            return;
        }

        const elapsed = Date.now() - bucket.lastRefillTime;
        const waitTime = Math.max(250, REFILL_RATE_MS - elapsed);
        console.log(chalk.yellow(`[TokenBucket] ⏳ ${session} reached its send limit. Pacing message by ${(waitTime / 1000).toFixed(1)}s...`));
        await new Promise(resolve => setTimeout(resolve, waitTime));
        refillTokens(bucket);
        bucket.tokens = Math.max(0, bucket.tokens - 1);
    });
    bucket.queue = next.catch(() => {});
    return next;
}

// ─────────────────────────────────────────────────────────────
// 2. OPT-OUT & REPORT PREVENTION (STOP / ARRÊT)
// ─────────────────────────────────────────────────────────────
// Both lists are compared with plainWords(): no accents, no punctuation.
const EXACT_STOP_KEYWORDS = new Set([
    'stop', 'arret', 'unsubscribe', 'quitter',
    'annuler', 'desinscrire', 'bloquer'
]);

const STOP_PHRASES = [
    'ne plus mecrire', 'ne plus m ecrire', 'ne m ecrivez plus', 'ne m ecris plus',
    'arrete de mecrire', 'arrete de m ecrire', 'arretez de mecrire', 'arretez de m ecrire',
    'pas interesse', 'laisse moi tranquille', 'laissez moi tranquille', 'supprimez mon numero'
];

/** Lower case, without accents, and words separated by single spaces ("M'écrire" -> "m ecrire"). */
function plainWords(text) {
    return String(text || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function isStopRequested(text = '') {
    const clean = plainWords(text);
    if (!clean) return false;

    // Exact single-word or two-word keyword
    if (EXACT_STOP_KEYWORDS.has(clean)) return true;

    // Phrase match in short messages (<= 8 words)
    const wordCount = clean.split(' ').length;
    if (wordCount <= 8) {
        if (STOP_PHRASES.some(phrase => clean.includes(phrase))) {
            return true;
        }
    }
    return false;
}

function resolveSessionScope(sockOrSession) {
    if (!sockOrSession) return null;
    if (typeof sockOrSession === 'string') {
        const digits = sockOrSession.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
        return /^\d{6,15}$/.test(digits) ? digits : null;
    }
    try {
        const bridgeState = require('./bridge/state');
        const key = bridgeState.sessionKeyForSocket(sockOrSession);
        if (key && /^\d{6,15}$/.test(key)) return key;
    } catch (_) {}
    const fromUser = String(sockOrSession?.user?.id || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
    return /^\d{6,15}$/.test(fromUser) ? fromUser : null;
}

function loadOptOutStore(file = OPTOUT_FILE) {
    const store = { bySession: new Map(), legacy: new Set() };
    try {
        if (fs.existsSync(file)) {
            const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (Array.isArray(parsed)) {
                for (const num of parsed) {
                    if (typeof num === 'string' && num) store.legacy.add(num);
                }
            } else if (parsed && typeof parsed === 'object') {
                if (Array.isArray(parsed.legacy)) {
                    for (const num of parsed.legacy) {
                        if (typeof num === 'string' && num) store.legacy.add(num);
                    }
                }
                if (parsed.bySession && typeof parsed.bySession === 'object') {
                    for (const [sess, list] of Object.entries(parsed.bySession)) {
                        if (/^\d{6,15}$/.test(sess) && Array.isArray(list)) {
                            store.bySession.set(sess, new Set(list.filter((v) => typeof v === 'string' && v)));
                        }
                    }
                }
            }
        }
    } catch (e) {
        console.error('[AntiSpam] Error reading optout file:', e.message);
    }
    return store;
}

function saveOptOutStore(store, file = OPTOUT_FILE) {
    try {
        const bySessionObj = {};
        for (const [sess, set] of store.bySession) {
            if (set.size > 0) bySessionObj[sess] = Array.from(set);
        }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(
            file,
            JSON.stringify({ _v: 2, bySession: bySessionObj, legacy: Array.from(store.legacy) }, null, 2),
            'utf8'
        );
    } catch (e) {
        console.error('[AntiSpam] Error writing optout file:', e.message);
    }
}

function extractDigitsFromJid(senderId) {
    if (typeof senderId !== 'string' || !senderId) return '';
    return senderId.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
}

function createOptOutManager(file = OPTOUT_FILE) {
    const store = loadOptOutStore(file);
    return {
        isContactOptedOut(senderId, sockOrSession = null) {
            const clean = extractDigitsFromJid(senderId);
            if (!clean) return false;
            const scope = resolveSessionScope(sockOrSession);
            if (scope) {
                const scopedSet = store.bySession.get(scope);
                return Boolean(scopedSet && scopedSet.has(clean));
            }
            if (store.legacy.has(clean)) return true;
            for (const set of store.bySession.values()) {
                if (set.has(clean)) return true;
            }
            return false;
        },
        registerOptOut(senderId, sockOrSession = null) {
            const clean = extractDigitsFromJid(senderId);
            if (!clean) return;
            const scope = resolveSessionScope(sockOrSession);
            if (scope) {
                let set = store.bySession.get(scope);
                if (!set) {
                    set = new Set();
                    store.bySession.set(scope, set);
                }
                set.add(clean);
            } else {
                store.legacy.add(clean);
            }
            saveOptOutStore(store, file);
        },
    };
}

const defaultOptOutManager = createOptOutManager(OPTOUT_FILE);

function isContactOptedOut(senderId, sockOrSession = null) {
    return defaultOptOutManager.isContactOptedOut(senderId, sockOrSession);
}

function registerOptOut(senderId, sockOrSession = null) {
    return defaultOptOutManager.registerOptOut(senderId, sockOrSession);
}

// ─────────────────────────────────────────────────────────────
// 3. HUMAN TAKEOVER KEYWORDS
// ─────────────────────────────────────────────────────────────
// Whole words, compared with plainWords(). "Personne" and "conseiller" also
// have everyday meanings ("une table pour 4 personnes", "me conseiller un
// produit"), so those two need the words around them.
const HUMAN_PATTERNS = [
    /\b(humain|agent|responsable|directeur|tchuekam|loic)\b/,
    /\bparler (a|avec) (quelqu ?un|une (vraie? )?personne)\b/,
    /\bvraie? personne\b/,
    /^(une )?personne$/,
    /(?<!\b(me|te|nous|vous) )\bconseill(er|ere)\b/,
];

function isHumanRequested(text = '') {
    const clean = plainWords(text);
    return HUMAN_PATTERNS.some((pattern) => pattern.test(clean));
}

// ─────────────────────────────────────────────────────────────
// 4. WARMUP RAMP CONTROLLER
// ─────────────────────────────────────────────────────────────
function loadWarmupState() {
    try {
        if (fs.existsSync(WARMUP_FILE)) {
            return JSON.parse(fs.readFileSync(WARMUP_FILE, 'utf8'));
        }
    } catch (_) {}
    const initial = {
        sessionStartedAt: Date.now(),
        dailyCounts: {}
    };
    try { fs.writeFileSync(WARMUP_FILE, JSON.stringify(initial, null, 2), 'utf8'); } catch (_) {}
    return initial;
}

let warmupWriteTimer = null;
function pruneOldWarmupDays(data) {
    if (!data?.dailyCounts || typeof data.dailyCounts !== 'object') return;
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    for (const dayKey of Object.keys(data.dailyCounts)) {
        const ts = Date.parse(dayKey);
        if (Number.isFinite(ts) && ts < cutoff) {
            delete data.dailyCounts[dayKey];
        }
    }
}

function saveWarmupState(data) {
    pruneOldWarmupDays(data);
    if (warmupWriteTimer) return;
    warmupWriteTimer = setTimeout(() => {
        warmupWriteTimer = null;
        const tmp = `${WARMUP_FILE}.${process.pid}.tmp`;
        fs.promises.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
            .then(() => fs.promises.rename(tmp, WARMUP_FILE))
            .catch(() => {});
    }, 500);
    if (typeof warmupWriteTimer.unref === 'function') warmupWriteTimer.unref();
}

let warmupState = loadWarmupState();

function getWarmupBucket(scope) {
    if (!scope) return warmupState;
    if (!warmupState.bySession || typeof warmupState.bySession !== 'object') {
        warmupState.bySession = {};
    }
    if (!warmupState.bySession[scope]) {
        warmupState.bySession[scope] = {
            sessionStartedAt: Date.now(),
            dailyCounts: {},
        };
    }
    return warmupState.bySession[scope];
}

/**
 * Returns allowed daily auto-reply limit based on account/session age
 */
function getWarmupDailyLimit(scope = null) {
    const bucket = getWarmupBucket(scope);
    const daysActive = Math.floor((Date.now() - (bucket.sessionStartedAt || Date.now())) / (1000 * 60 * 60 * 24));
    if (daysActive <= 3) return { daysActive, limit: 15, bucket };
    if (daysActive <= 7) return { daysActive, limit: 35, bucket };
    if (daysActive <= 14) return { daysActive, limit: 70, bucket };
    return { daysActive, limit: 200, bucket }; // Standard mature limit
}

// Helper to check if a sender is the owner
function isOwner(senderId, activeSettings) {
    const ownerNum = String((activeSettings && activeSettings.ownerNumber) || '');
    const cleanedOwner = ownerNum.replace(/[^0-9]/g, '');
    const cleanedSender = extractDigitsFromJid(senderId);
    return !!cleanedSender && cleanedSender === cleanedOwner;
}

function getOrInitContactState(senderId, now, scope = null) {
    const key = scope ? `${scope}:${senderId}` : senderId;
    if (!state.has(key)) {
        if (state.size >= 2000) {
            const oldestKey = state.keys().next().value;
            if (oldestKey !== undefined) state.delete(oldestKey);
        }
        state.set(key, {
            hourlyCount: 0,
            hourStart: now,
            unansweredCount: 0,
            blacklisted: false
        });
    }
    return state.get(key);
}

/**
 * Comprehensive incoming message security gate
 */
async function processSecurityCheck(sock, senderId, senderName, activeSettings, incomingText = '') {
    const now = Date.now();
    const sessionScope = resolveSessionScope(sock);

    // Owner Bypass Check
    if (isOwner(senderId, activeSettings)) {
        return { allowed: true };
    }

    // Check if contact already opted out for this session
    if (isContactOptedOut(senderId, sessionScope)) {
        console.log(chalk.yellow(`[AntiSpam] Silently ignoring message from opted-out contact ${senderId.split('@')[0]}`));
        return { allowed: false, reason: 'ALREADY_OPTED_OUT' };
    }

    // Check for explicit Opt-Out (STOP)
    if (isStopRequested(incomingText)) {
        registerOptOut(senderId, sessionScope);
        console.log(chalk.bold(chalk.red(`[AntiSpam] 🛑 Contact ${senderId.split('@')[0]} requested STOP. Opted out permanently.`)));
        
        try {
            const bridgeState = require('./bridge/state');
            const { getReporter, extractChatRef } = require('./bridge/reporter');
            const session = bridgeState.sessionKeyForSocket(sock);
            if (session) {
                const chatRef = extractChatRef(senderId);
                getReporter().reportContactOptedOut(session, chatRef);
            }
        } catch (_) {}

        try {
            await sock.sendMessage(senderId, {
                text: "✅ Votre demande d'arrêt a bien été prise en compte. Vous ne recevrez plus aucun message automatique de notre part. Bonne continuation !"
            });
        } catch (_) {}

        // Notify owner
        try {
            const ownerNum = ownerAlertJid(sock, activeSettings);
            if (ownerNum) await sock.sendMessage(ownerNum, {
                text: `ℹ️ *Notification Opt-Out*\n\nLe contact @${senderId.split('@')[0]} a envoyé *STOP* et a été désinscrit automatiquement pour protéger le numéro des signalements.`,
                mentions: [senderId]
            });
        } catch (_) {}

        return { allowed: false, reason: 'OPT_OUT_REQUESTED' };
    }

    // Check for Human Agent Request
    if (isHumanRequested(incomingText)) {
        console.log(chalk.bold(chalk.cyan(`[AntiSpam] 👤 Contact ${senderId.split('@')[0]} requested a human agent.`)));
        
        try {
            const bridgeState = require('./bridge/state');
            const { getReporter, extractChatRef } = require('./bridge/reporter');
            const session = bridgeState.sessionKeyForSocket(sock);
            if (session) {
                const chatRef = extractChatRef(senderId);
                getReporter().reportAiPaused(session, chatRef, Date.now() + 10 * 60 * 1000);
            }
        } catch (_) {}

        try {
            await sock.sendMessage(senderId, {
                text: "Bien reçu ! Je mets en pause mes réponses automatiques dans cette conversation. Un conseiller humain de l'équipe Tchuek-Tech prendra le relais sous peu. Merci de votre patience !"
            });
        } catch (_) {}

        // Notify owner and pause AI in memory
        try {
            const ownerNum = ownerAlertJid(sock, activeSettings);
            if (ownerNum) await sock.sendMessage(ownerNum, {
                text: `🚨 *DEMANDE DE CONSEILLER HUMAIN*\n\nLe prospect @${senderId.split('@')[0]} (${senderName}) a demandé à parler à une personne.\n\n_⏸️ L'IA a été mise en pause pour vous laisser la main._`,
                mentions: [senderId]
            });
        } catch (_) {}

        return { allowed: false, reason: 'HUMAN_TAKEOVER_REQUESTED', pauseAi: true };
    }

    // Warmup Ramp Check (per session when available)
    const todayKey = new Date().toISOString().split('T')[0];
    const { daysActive, limit: warmupLimit, bucket: warmupBucket } = getWarmupDailyLimit(sessionScope);
    const todayCount = (warmupBucket.dailyCounts[todayKey] || 0);

    if (todayCount >= warmupLimit) {
        console.log(chalk.red(`[Warmup Ramp] ⚠️ Daily safety ceiling reached (${todayCount}/${warmupLimit} on Day ${daysActive}). Protecting account from suspension.`));
        return { allowed: false, reason: 'WARMUP_DAILY_CAP_REACHED' };
    }

    // Initialize in-memory state if not present
    const contactState = getOrInitContactState(senderId, now, sessionScope);

    // Rule 2 Check & Reset: If prospect messages us, lift any unanswered blacklist
    if (contactState.blacklisted) {
        contactState.blacklisted = false;
        contactState.unansweredCount = 0;
        console.log(chalk.bold(chalk.blue(`[AntiSpam] Unblacklisted ${senderId.split('@')[0]} — contact replied`)));
    } else {
        contactState.unansweredCount = 0;
    }

    // Reset hourly count if 1-hour window expired
    if (now - contactState.hourStart > 3600000) {
        contactState.hourlyCount = 0;
        contactState.hourStart = now;
    }

    // Rule 1 Enforcement: Hourly Cap per contact
    if (contactState.hourlyCount >= 20) {
        const silentUntil = new Date(contactState.hourStart + 3600000).toLocaleTimeString('fr-FR', { timeZone: 'Africa/Douala' });
        console.log(chalk.bold(chalk.yellow(`[AntiSpam] Cap reached for ${senderId.split('@')[0]} — silent until ${silentUntil}`)));
        return { allowed: false, reason: 'HOURLY_LIMIT_EXCEEDED' };
    }

    return { allowed: true };
}

/**
 * Tracks that a bot response was successfully sent to the contact.
 */
async function recordBotResponse(sock, senderId, senderName, activeSettings) {
    if (isOwner(senderId, activeSettings)) {
        return;
    }

    const sessionScope = resolveSessionScope(sock);
    // Increment warmup daily count
    const todayKey = new Date().toISOString().split('T')[0];
    const warmupBucket = getWarmupBucket(sessionScope);
    warmupBucket.dailyCounts[todayKey] = (warmupBucket.dailyCounts[todayKey] || 0) + 1;
    saveWarmupState(warmupState);

    const contactState = getOrInitContactState(senderId, Date.now(), sessionScope);

    if (Date.now() - contactState.hourStart > 3600000) {
        contactState.hourlyCount = 0;
        contactState.hourStart = Date.now();
    }

    contactState.hourlyCount++;
    contactState.unansweredCount++;

    // Blacklist prospect permanently if they ignore 2 consecutive bot messages
    if (contactState.unansweredCount >= 2) {
        contactState.blacklisted = true;
        console.log(chalk.bold(chalk.red(`[AntiSpam] Blacklisted ${senderId.split('@')[0]} — 2 unanswered messages`)));

        try {
            const ownerJid = ownerAlertJid(sock, activeSettings);

            const alertText = `🚨 *TCHUEK-TECH SECURITY ALERT* 🚨\n\n*Prospect mis en sourdine (Lead froid)*\n👤 *Nom*: ${senderName}\n📱 *Numéro*: @${senderId.split('@')[0]}\n🕒 *Heure*: ${new Date().toLocaleString('fr-FR', { timeZone: 'Africa/Douala' })}\n\n*Raison*: 2 messages du bot restés sans réponse. Le bot n'enverra plus de relance automatique pour éviter les signalements. Vous pouvez reprendre la main manuellement.`;

            if (ownerJid) await sock.sendMessage(ownerJid, { 
                text: alertText, 
                mentions: [senderId] 
            });
        } catch (alertErr) {
            console.error('[AntiSpam] Failed to dispatch owner alert:', alertErr.message);
        }
    }
}

module.exports = {
    processSecurityCheck,
    recordBotResponse,
    acquireSendSlot,
    isContactOptedOut,
    registerOptOut,
    createOptOutManager,
    isStopRequested,
    isHumanRequested
};
