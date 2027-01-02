/**
 * MboWazap bridge — Baileys outbound event reporting layer.
 *
 * Coordinates transforming real WhatsApp events (incoming & outgoing messages,
 * delivery statuses, reactions, connection changes, and Davila CRM insights)
 * into signed, idempotent Mbowazap protocol batches delivered to wacrm.
 *
 * Requirements:
 *  - Fully asynchronous and non-blocking: never crashes or delays Baileys socket.
 *  - Idempotent: deterministic event IDs prevent duplicate CRM rows on retry/restart.
 *  - Media streaming: uploads binary media to /api/mbowazap/media before emitting message.
 *  - Actor classification: anything this process sends through the socket
 *    is automation (origin: 'davila'); a fromMe message that did not pass
 *    through it was typed on another device — the phone (origin: 'phone')
 *    — and is what counts as a human takeover.
 *  - Echo suppression: suppresses messages originated by wacrm (/bridge/send).
 *  - One-to-one chats only: wacrm has no group conversations, so group,
 *    broadcast and newsletter traffic is never reported.
 */

const crypto = require('crypto');
const { getWacrmClient, MEDIA_MAX_BYTES } = require('./wacrmClient');
const { deterministicEventId, SESSION_PATTERN, CONTACT_PATTERN } = require('./protocol');
const bridgeState = require('./state');

const DAVILA_SENT_TTL_MS = 10 * 60 * 1000;
const MAX_REPORTED_TEXT_LENGTH = 60000;

function firstText(...values) {
    for (const value of values) {
        if (typeof value === 'string' && value.trim()) {
            return value.trim().slice(0, MAX_REPORTED_TEXT_LENGTH);
        }
    }
    return undefined;
}

function parseNativeFlowParams(response) {
    const raw = response?.nativeFlowResponseMessage?.paramsJson;
    if (typeof raw !== 'string') return {};
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
        return {};
    }
}

/**
 * Extracts inner message content from standard Baileys wrappers
 */
function unwrapMessage(content) {
    if (!content) return null;
    if (content.ephemeralMessage?.message) return unwrapMessage(content.ephemeralMessage.message);
    if (content.viewOnceMessage?.message) return unwrapMessage(content.viewOnceMessage.message);
    if (content.viewOnceMessageV2?.message) return unwrapMessage(content.viewOnceMessageV2.message);
    if (content.documentWithCaptionMessage?.message) return unwrapMessage(content.documentWithCaptionMessage.message);
    return content;
}

/** A one-to-one chat (phone- or LID-addressed), not a group/broadcast/newsletter. */
function isDirectChat(jid) {
    return /@(s\.whatsapp\.net|lid)$/.test(String(jid || ''));
}

/**
 * Extracts ChatRef (phone, lid, pushName) from remoteJid, participant, pushName, and optional alt JIDs
 */
function extractChatRef(remoteJid, participant = null, pushName = null, extraJids = []) {
    const chat = {};
    const jids = [remoteJid, participant, ...(Array.isArray(extraJids) ? extraJids : [])].filter(Boolean);

    for (const jid of jids) {
        const parts = String(jid).split('@');
        if (parts.length !== 2) continue;
        const cleanUser = parts[0].split(':')[0].replace(/[^0-9]/g, '');
        const server = parts[1];
        if ((server === 's.whatsapp.net' || server === 'c.us') && SESSION_PATTERN.test(cleanUser)) {
            if (!chat.phone) chat.phone = cleanUser;
        } else if (server === 'lid' && CONTACT_PATTERN.test(cleanUser)) {
            if (!chat.lid) chat.lid = cleanUser;
        }
    }

    if (pushName && typeof pushName === 'string' && pushName.trim()) {
        chat.pushName = pushName.trim().slice(0, 256);
    }

    return chat;
}

/**
 * Maps Baileys message content to protocol MessageKind and metadata
 */
function inspectMessageContent(innerMsg) {
    if (!innerMsg) return { kind: 'unsupported', text: '[Empty message]' };

    if (innerMsg.reactionMessage) {
        return {
            kind: 'reaction',
            reaction: innerMsg.reactionMessage,
        };
    }

    if (innerMsg.conversation) {
        return { kind: 'text', text: innerMsg.conversation };
    }
    if (innerMsg.extendedTextMessage) {
        return {
            kind: 'text',
            text: innerMsg.extendedTextMessage.text || '',
            quotedId: innerMsg.extendedTextMessage.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.buttonsMessage) {
        const message = innerMsg.buttonsMessage;
        const options = (Array.isArray(message.buttons) ? message.buttons : [])
            .map((button) => firstText(button?.buttonText?.displayText, button?.buttonId))
            .filter(Boolean)
            .map((label) => `- ${label}`);
        return {
            kind: 'text',
            text: [message.contentText, ...options, message.footerText]
                .filter((part) => typeof part === 'string' && part.trim())
                .join('\n')
                .slice(0, MAX_REPORTED_TEXT_LENGTH),
            quotedId: message.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.listMessage) {
        const message = innerMsg.listMessage;
        const rows = (Array.isArray(message.sections) ? message.sections : [])
            .flatMap((section) => (Array.isArray(section?.rows) ? section.rows : []))
            .map((row) => {
                const label = firstText(row?.title, row?.rowId);
                const description = firstText(row?.description);
                return label ? `- ${label}${description ? `: ${description}` : ''}` : null;
            })
            .filter(Boolean);
        return {
            kind: 'text',
            text: [message.title, message.description, ...rows, message.footerText]
                .filter((part) => typeof part === 'string' && part.trim())
                .join('\n')
                .slice(0, MAX_REPORTED_TEXT_LENGTH),
            quotedId: message.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.buttonsResponseMessage) {
        const response = innerMsg.buttonsResponseMessage;
        return {
            kind: 'text',
            text: firstText(response.selectedDisplayText, response.selectedButtonId) || '[Button reply]',
            quotedId: response.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.templateButtonReplyMessage) {
        const response = innerMsg.templateButtonReplyMessage;
        return {
            kind: 'text',
            text: firstText(response.selectedDisplayText, response.selectedId) || '[Template button reply]',
            quotedId: response.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.listResponseMessage) {
        const response = innerMsg.listResponseMessage;
        return {
            kind: 'text',
            text: firstText(response.title, response.singleSelectReply?.title, response.singleSelectReply?.selectedRowId) || '[List reply]',
            quotedId: response.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.interactiveResponseMessage) {
        const response = innerMsg.interactiveResponseMessage;
        const params = parseNativeFlowParams(response);
        return {
            kind: 'text',
            text: firstText(
                params.display_text,
                params.title,
                response.body?.text,
                params.selected_id,
                params.id
            ) || '[Interactive reply]',
            quotedId: response.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.imageMessage) {
        return {
            kind: 'image',
            mediaType: 'image',
            raw: innerMsg.imageMessage,
            mimeType: innerMsg.imageMessage.mimetype || 'image/jpeg',
            text: innerMsg.imageMessage.caption || undefined,
            quotedId: innerMsg.imageMessage.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.videoMessage) {
        return {
            kind: 'video',
            mediaType: 'video',
            raw: innerMsg.videoMessage,
            mimeType: innerMsg.videoMessage.mimetype || 'video/mp4',
            text: innerMsg.videoMessage.caption || undefined,
            quotedId: innerMsg.videoMessage.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.audioMessage) {
        return {
            kind: 'audio',
            mediaType: 'audio',
            raw: innerMsg.audioMessage,
            mimeType: innerMsg.audioMessage.mimetype || 'audio/ogg; codecs=opus',
            quotedId: innerMsg.audioMessage.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.documentMessage) {
        return {
            kind: 'document',
            mediaType: 'document',
            raw: innerMsg.documentMessage,
            mimeType: innerMsg.documentMessage.mimetype || 'application/octet-stream',
            filename: innerMsg.documentMessage.fileName || 'document',
            text: innerMsg.documentMessage.caption || undefined,
            quotedId: innerMsg.documentMessage.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.stickerMessage) {
        return {
            kind: 'sticker',
            mediaType: 'sticker',
            raw: innerMsg.stickerMessage,
            mimeType: innerMsg.stickerMessage.mimetype || 'image/webp',
            quotedId: innerMsg.stickerMessage.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.locationMessage || innerMsg.liveLocationMessage) {
        const loc = innerMsg.locationMessage || innerMsg.liveLocationMessage;
        return {
            kind: 'location',
            location: {
                latitude: loc.degreesLatitude,
                longitude: loc.degreesLongitude,
                name: loc.name || undefined,
                address: loc.address || undefined,
            },
            quotedId: loc.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.contactMessage) {
        const contact = innerMsg.contactMessage;
        const vcard = typeof contact.vcard === 'string'
            ? contact.vcard.slice(0, MAX_REPORTED_TEXT_LENGTH)
            : '';
        return {
            kind: 'text',
            text: [`Shared contact: ${firstText(contact.displayName) || 'Contact'}`, vcard].filter(Boolean).join('\n'),
            quotedId: contact.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.contactsArrayMessage) {
        const contacts = Array.isArray(innerMsg.contactsArrayMessage.contacts)
            ? innerMsg.contactsArrayMessage.contacts
            : [];
        const text = contacts.map((contact) => {
            const name = firstText(contact?.displayName) || 'Contact';
            const vcard = typeof contact?.vcard === 'string' ? contact.vcard : '';
            return [`Shared contact: ${name}`, vcard].filter(Boolean).join('\n');
        }).join('\n\n');
        return {
            kind: 'text',
            text: (text || '[Shared contacts]').slice(0, MAX_REPORTED_TEXT_LENGTH),
            quotedId: innerMsg.contactsArrayMessage.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.pollCreationMessage || innerMsg.pollCreationMessageV3) {
        const poll = innerMsg.pollCreationMessage || innerMsg.pollCreationMessageV3;
        const options = Array.isArray(poll.options)
            ? poll.options.map((option) => firstText(option?.optionName)).filter(Boolean)
            : [];
        return {
            kind: 'text',
            text: [`Poll: ${firstText(poll.name) || 'Untitled'}`, ...options.map((option) => `- ${option}`)].join('\n').slice(0, MAX_REPORTED_TEXT_LENGTH),
            quotedId: poll.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.pollUpdateMessage) {
        return { kind: 'text', text: '[Poll response]' };
    }
    if (innerMsg.productMessage) {
        const product = innerMsg.productMessage.product || {};
        return {
            kind: 'text',
            text: [`Shared product: ${firstText(product.title) || 'Product'}`, firstText(product.description)].filter(Boolean).join('\n'),
            quotedId: innerMsg.productMessage.contextInfo?.stanzaId,
        };
    }
    if (innerMsg.orderMessage) {
        const order = innerMsg.orderMessage;
        const details = [`Order received${Number.isInteger(order.itemCount) ? ` (${order.itemCount} item${order.itemCount === 1 ? '' : 's'})` : ''}`];
        if (order.orderId) details.push(`Order ID: ${String(order.orderId).slice(0, 128)}`);
        if (order.status) details.push(`Status: ${String(order.status).slice(0, 128)}`);
        return { kind: 'text', text: details.join('\n'), quotedId: order.contextInfo?.stanzaId };
    }

    const unsupportedType = Object.keys(innerMsg).find((key) => innerMsg[key] !== undefined && innerMsg[key] !== null);
    return {
        kind: 'unsupported',
        text: `[Unsupported WhatsApp message${unsupportedType ? `: ${unsupportedType}` : ''}]`,
    };
}

function normalizeTimestamp(ts) {
    if (!ts) return Math.floor(Date.now() / 1000);
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return Math.floor(Date.now() / 1000);
    return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
}

function createReporter({
    getClient = getWacrmClient,
    state = bridgeState,
    log = console,
    now = () => Date.now(),
    downloadMediaImpl = null,
} = {}) {
    const davilaSentMap = new Map(); // msgId -> expiresAt
    const selfIdentities = new Map(); // session -> { sock, selfPhone, selfLid }

    // wacrm de-duplicates event ids forever. Events that can legitimately happen
    // again (a second opt-out, un-pausing twice) need an id per occurrence; retries
    // are safe because the id is stamped once and stored with the batch.
    let occurrences = 0;
    const occurrence = () => `${now()}.${++occurrences}`;

    function cleanSelfDigits(jid) {
        const digits = String(jid || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
        return digits || undefined;
    }

    function getSelfIdentity(session) {
        const entry = selfIdentities.get(session);
        const rawLid = entry?.sock?.user?.lid || entry?.sock?.authState?.creds?.me?.lid;
        return {
            selfPhone: entry?.selfPhone || session,
            selfLid: cleanSelfDigits(rawLid) || entry?.selfLid,
        };
    }

    function extraJidsForMessageKey(key) {
        if (!key || !isDirectChat(key.remoteJid)) return [];
        if (!key.fromMe) {
            return [
                key.remoteJidAlt,
                key.senderPn,
                key.senderLid,
                key.participantPn,
                key.participantLid,
                key.participantAlt,
            ].filter(Boolean);
        }
        // On fromMe stanzas, senderPn/senderLid identify our own account, never the customer.
        return [key.remoteJidAlt, key.recipientPn, key.recipientLid].filter(Boolean);
    }

    function enrichChat(session, chat) {
        if (!chat) return chat;
        if (chat.lid && chat.phone) {
            state.registerLidPhoneMapping?.(chat.lid, chat.phone, { ...getSelfIdentity(session), session });
        } else if (chat.lid && !chat.phone) {
            const phone = state.getPhoneForLid?.(chat.lid, session);
            if (phone) chat.phone = phone;
        } else if (chat.phone && !chat.lid) {
            const lid = state.getLidForPhone?.(chat.phone, session);
            if (lid) chat.lid = lid;
        }
        return chat;
    }

    function phoneDigitsToJid(rawPhone) {
        const digits = cleanSelfDigits(rawPhone);
        return digits && SESSION_PATTERN.test(digits) ? `${digits}@s.whatsapp.net` : null;
    }

    function learnFromContactOrChat(session, obj) {
        if (!obj || typeof obj !== 'object') return false;
        const primary = obj.id || obj.jid || obj.pnJid || obj.lid || obj.lidJid;
        if (primary && !isDirectChat(primary)) return false;
        const extras = [obj.jid, obj.pnJid, obj.lid, obj.lidJid, phoneDigitsToJid(obj.phoneNumber)].filter(Boolean);
        const chat = extractChatRef(primary, null, null, extras);
        if (chat.lid && chat.phone) {
            return Boolean(state.registerLidPhoneMapping?.(chat.lid, chat.phone, { ...getSelfIdentity(session), session }));
        }
        return false;
    }

    function getDownloader() {
        if (downloadMediaImpl) return downloadMediaImpl;
        try {
            return require('@whiskeysockets/baileys').downloadContentFromMessage;
        } catch (_) {
            return null;
        }
    }

    function markDavilaSent(messageId) {
        if (!messageId) return;
        const t = now();
        for (const [id, exp] of davilaSentMap) {
            if (exp <= t) davilaSentMap.delete(id);
        }
        davilaSentMap.set(messageId, t + DAVILA_SENT_TTL_MS);
    }

    function isDavilaSent(messageId) {
        if (!messageId) return false;
        const exp = davilaSentMap.get(messageId);
        return exp !== undefined && exp > now();
    }

    /**
     * Download media stream and upload to wacrm's /api/mbowazap/media endpoint.
     */
    async function handleMediaUpload(session, rawMsg, mediaType, mimeType, filename) {
        const client = getClient();
        if (!client || !client.isConfigured()) return null;

        const downloadFn = getDownloader();
        if (!downloadFn) {
            log.warn('[wacrm-reporter] downloadContentFromMessage not available; skipping media upload');
            return null;
        }

        try {
            const stream = await downloadFn(rawMsg, mediaType);
            const chunks = [];
            let total = 0;
            for await (const chunk of stream) {
                total += chunk.length;
                if (total > MEDIA_MAX_BYTES) {
                    throw new Error(`Media size exceeds limit (${MEDIA_MAX_BYTES} bytes)`);
                }
                chunks.push(chunk);
            }
            const buffer = Buffer.concat(chunks);
            const uploaded = await client.uploadMedia(session, buffer, { mimeType, filename });
            return uploaded;
        } catch (err) {
            log.warn(`[wacrm-reporter] Failed to upload media: ${err.message}`);
            return null;
        }
    }

    /**
     * Report an inbound or outbound message to wacrm.
     */
    async function processMessage(session, mek, historical = false) {
        if (!SESSION_PATTERN.test(String(session))) return;
        if (!mek || !mek.key) return;

        const messageId = mek.key.id;
        if (!messageId) return;

        const isFromMe = Boolean(mek.key.fromMe);

        // Echo check: If this outbound message was sent by wacrm via /bridge/send, skip reporting
        if (isFromMe && state.wasSentByCrm(messageId)) {
            return;
        }

        const remoteJid = mek.key.remoteJid;
        if (!isDirectChat(remoteJid)) return;

        const inner = unwrapMessage(mek.message);
        if (!inner) return;

        const inspected = inspectMessageContent(inner);

        const chat = enrichChat(
            session,
            extractChatRef(remoteJid, mek.key.participant, mek.pushName, extraJidsForMessageKey(mek.key))
        );
        if (!chat.phone && !chat.lid) {
            // Cannot attribute conversation to a valid contact phone or LID
            return;
        }

        // If it's a reaction message disguised as a message upsert
        if (inspected.kind === 'reaction' && inspected.reaction) {
            const r = inspected.reaction;
            const targetId = r.key?.id;
            if (targetId) {
                // Keyed by the reaction message itself. wacrm de-duplicates event
                // ids forever, so an id built from target + emoji would swallow
                // the second 👍 after the customer removed the first one.
                const eventId = deterministicEventId(session, 'reaction', messageId);
                getClient()?.emit(
                    session,
                    'reaction',
                    {
                        id: messageId,
                        chat,
                        targetId,
                        emoji: r.text || '',
                        fromMe: isFromMe,
                    },
                    eventId
                );
            }
            return;
        }

        const timestamp = normalizeTimestamp(mek.messageTimestamp);
        const direction = isFromMe ? 'outbound' : 'inbound';
        let origin = 'customer';
        if (isFromMe) {
            origin = isDavilaSent(messageId) ? 'davila' : 'phone';
            // Historical messages imported on initial connect must never trigger
            // a live human takeover pause across the entire address book.
            if (!historical && origin === 'phone') {
                const contact = chat.phone || chat.lid;
                if (contact) {
                    const until = now() + (Number(process.env.MBOWAZAP_HANDOFF_MINUTES) || 120) * 60 * 1000;
                    state.setContactPause(contact, until, session);
                    state.cancelActiveDavilaRun?.(contact, 'phone_outbound_detected', session);
                }
            }
        }

        let mediaPayload = undefined;
        if (inspected.raw && inspected.mediaType) {
            const uploaded = await handleMediaUpload(
                session,
                inspected.raw,
                inspected.mediaType,
                inspected.mimeType,
                inspected.filename
            );
            if (uploaded?.url) {
                mediaPayload = {
                    url: uploaded.url,
                    mimeType: uploaded.mimeType || inspected.mimeType,
                    filename: inspected.filename,
                    sizeBytes: uploaded.sizeBytes,
                };
            }
        }

        const messagePayload = {
            id: messageId,
            direction,
            origin,
            chat,
            timestamp,
            kind: inspected.kind,
        };

        if (inspected.text) messagePayload.text = inspected.text;
        if (historical) messagePayload.history = true;
        if (mediaPayload) messagePayload.media = mediaPayload;
        if (inspected.location) messagePayload.location = inspected.location;
        if (inspected.quotedId) messagePayload.quotedId = inspected.quotedId;

        const eventId = deterministicEventId(session, 'message', messageId);
        getClient()?.emit(session, 'message', messagePayload, eventId);
    }

    /**
     * Safe wrapper for message processing that never rejects or throws.
     */
    function reportMessageSafe(session, mek, historical = false) {
        setImmediate(async () => {
            try {
                await processMessage(session, mek, historical);
            } catch (err) {
                log.error(`[wacrm-reporter] Error reporting message ${mek?.key?.id}:`, err.message);
            }
        });
    }

    /**
     * Map Baileys status integer to protocol Status: 'sent' | 'delivered' | 'read' | 'failed'
     */
    function mapBaileysStatus(statusCode) {
        // Baileys WAMessageStatus enum:
        // 0: ERROR
        // 1: PENDING
        // 2: SERVER_ACK
        // 3: DELIVERY_ACK
        // 4: READ
        // 5: PLAYED
        switch (statusCode) {
            case 0:
                return 'failed';
            case 2:
                return 'sent';
            case 3:
                return 'delivered';
            case 4:
            case 5:
                return 'read';
            default:
                return null;
        }
    }

    /**
     * Report message status updates (messages.update).
     */
    function reportStatusUpdate(session, update) {
        if (!SESSION_PATTERN.test(String(session))) return;
        if (!update || !update.key || update.update?.status === undefined) return;

        if (!isDirectChat(update.key.remoteJid)) return;
        const messageId = update.key.id;
        const mappedStatus = mapBaileysStatus(update.update.status);
        if (!mappedStatus) return;

        if (update.update.status === 0) {
            log.warn(
                `[wacrm-reporter] WhatsApp message ${messageId} failed delivery (remoteJid=${update.key.remoteJid}, stub=${JSON.stringify(update.update?.messageStubParameters || [])})`
            );
        }

        const chat = enrichChat(
            session,
            extractChatRef(update.key.remoteJid, update.key.participant, null, extraJidsForMessageKey(update.key))
        );
        if (!chat.phone && !chat.lid) return;

        const eventId = deterministicEventId(session, 'status', `${messageId}:${mappedStatus}`);
        getClient()?.emit(
            session,
            'status',
            {
                id: messageId,
                chat,
                status: mappedStatus,
            },
            eventId
        );
    }

    /**
     * Report a reaction from Baileys' `messages.reaction`, whose items are
     * { key: the message reacted to, reaction: { text, key: the reaction message } }.
     * Shares its event id with the copy seen in messages.upsert, so wacrm stores it once.
     */
    function reportReaction(session, reactionUpdate) {
        if (!SESSION_PATTERN.test(String(session))) return;
        if (!reactionUpdate || !reactionUpdate.key) return;
        if (!isDirectChat(reactionUpdate.key.remoteJid)) return;

        const targetId = reactionUpdate.key.id;
        const reactionKey = reactionUpdate.reaction?.key;
        if (!targetId || !reactionKey?.id) return;
        const chat = enrichChat(
            session,
            extractChatRef(reactionUpdate.key.remoteJid, null, null, [
                reactionKey.remoteJid,
                ...extraJidsForMessageKey(reactionKey),
            ])
        );
        if (!chat.phone && !chat.lid) return;

        const emoji = reactionUpdate.reaction?.text ?? '';
        const fromMe = Boolean(reactionKey.fromMe);
        const eventId = deterministicEventId(session, 'reaction', reactionKey.id);

        getClient()?.emit(
            session,
            'reaction',
            {
                id: reactionKey.id,
                chat,
                targetId,
                emoji,
                fromMe,
            },
            eventId
        );
    }

    /**
     * Report connection lifecycle events.
     */
    function reportConnection(session, status, me = null, pairingRef = null, reason = null) {
        if (!SESSION_PATTERN.test(String(session))) return;

        const payload = { status };
        if (me && me.phone) {
            payload.me = { phone: me.phone, name: me.name || undefined };
        }
        if (pairingRef) payload.pairingRef = pairingRef;
        if (reason) payload.reason = String(reason).slice(0, 512);

        // Unique per occurrence: wacrm de-duplicates event ids forever, so an
        // id derived from status + ref alone made every reconnect after the
        // first a "duplicate" — wacrm kept showing the number disconnected
        // and stopped syncing the Davila switch to it. Retries of one event
        // keep its id: it is stamped once and stored with the batch.
        const eventId = deterministicEventId(
            session,
            'connection',
            `${status}:${pairingRef || 'direct'}:${now()}`
        );
        getClient()?.emit(session, 'connection', payload, eventId);
    }

    /**
     * Report a closed deal / hot lead from Davila.
     */
    function reportDealClosed(session, chat, deal = {}) {
        if (!SESSION_PATTERN.test(String(session))) return;
        if (!chat?.phone && !chat?.lid) return;

        const key = chat.phone || chat.lid;
        // An external order id names one sale for good; without one, the same pack
        // can be bought again (wacrm ignores a second win shortly after the first).
        const eventId = deterministicEventId(
            session,
            'deal.closed',
            `${key}:${deal.externalDealId || `${deal.pack || 'closed'}:${occurrence()}`}`
        );

        const payload = { chat };
        if (deal.pack) payload.pack = String(deal.pack).slice(0, 64);
        if (deal.value !== undefined && deal.value !== null) payload.value = Number(deal.value);
        if (deal.currency) payload.currency = String(deal.currency).slice(0, 10);
        if (deal.externalDealId) payload.externalDealId = String(deal.externalDealId).slice(0, 128);

        getClient()?.emit(session, 'deal.closed', payload, eventId);
    }

    /**
     * Report contact profile facts extracted by Davila.
     */
    function reportContactFacts(session, chat, facts = {}) {
        if (!SESSION_PATTERN.test(String(session))) return;
        if (!chat?.phone && !chat?.lid) return;

        const cleanFacts = {};
        if (facts.name && facts.name !== 'unknown') cleanFacts.name = String(facts.name).slice(0, 256);
        if (facts.businessType && facts.businessType !== 'unknown') cleanFacts.businessType = String(facts.businessType).slice(0, 256);
        if (facts.location && facts.location !== 'unknown') cleanFacts.location = String(facts.location).slice(0, 256);
        if (facts.interestedPack && facts.interestedPack !== 'unknown') cleanFacts.interestedPack = String(facts.interestedPack).slice(0, 64);

        if (Object.keys(cleanFacts).length === 0) return;

        const key = chat.phone || chat.lid;
        const factsHash = crypto.createHash('sha256').update(JSON.stringify(cleanFacts)).digest('hex').slice(0, 16);
        const eventId = deterministicEventId(session, 'contact.facts', `${key}:${factsHash}:${occurrence()}`);

        getClient()?.emit(session, 'contact.facts', { chat, facts: cleanFacts }, eventId);
    }

    function reportContactProfile(session, contact) {
        if (!contact || typeof contact !== 'object') return;
        const primaryJid = contact.id || contact.jid || contact.pnJid;
        if (primaryJid && !isDirectChat(primaryJid) && !contact.lid && !contact.lidJid) return;
        if (typeof contact.id === 'string' && /@(g\.us|broadcast|newsletter)$/i.test(contact.id)) return;
        const name = firstText(contact.name, contact.verifiedName, contact.businessName, contact.notify);
        const extraJids = [
            contact.jid,
            contact.pnJid,
            contact.lid,
            contact.lidJid,
            phoneDigitsToJid(contact.phoneNumber),
        ].filter(Boolean);
        const chat = enrichChat(session, extractChatRef(primaryJid, null, name, extraJids));
        if (!chat.phone && !chat.lid) return;
        const identity = [chat.phone, chat.lid].filter(Boolean).join('|');
        const eventId = deterministicEventId(session, 'contact.upsert', `${identity}:${name || ''}`);
        getClient()?.emit(session, 'contact.upsert', { chat, ...(name ? { name } : {}) }, eventId);
    }

    function reportContactProfiles(session, contacts) {
        if (!Array.isArray(contacts)) return;
        for (const contact of contacts) {
            try {
                reportContactProfile(session, contact);
            } catch (err) {
                log.warn('[wacrm-reporter] Failed to report contact profile:', err.message);
            }
        }
    }

    /**
     * Report Tally order form submission event.
     */
    function reportTallySubmitted(session, chat) {
        if (!SESSION_PATTERN.test(String(session))) return;
        if (!chat?.phone && !chat?.lid) return;

        const key = chat.phone || chat.lid;
        const eventId = deterministicEventId(session, 'tally.submitted', key);
        getClient()?.emit(session, 'tally.submitted', { chat }, eventId);
    }

    /**
     * Report explicit contact opt-out (STOP).
     */
    function reportContactOptedOut(session, chat) {
        if (!SESSION_PATTERN.test(String(session))) return;
        if (!chat?.phone && !chat?.lid) return;

        const key = chat.phone || chat.lid;
        const eventId = deterministicEventId(session, 'contact.opted_out', `${key}:${occurrence()}`);
        getClient()?.emit(session, 'contact.opted_out', { chat }, eventId);
    }

    /**
     * Report Davila AI pause for a contact.
     */
    function reportAiPaused(session, chat, until) {
        if (!SESSION_PATTERN.test(String(session))) return;
        if (!chat?.phone && !chat?.lid) return;

        const key = chat.phone || chat.lid;
        const eventId = deterministicEventId(session, 'ai.paused', `${key}:${until ?? 'unpaused'}:${occurrence()}`);
        getClient()?.emit(session, 'ai.paused', { chat, until: until ?? null }, eventId);
    }

    /**
     * Attach socket event listeners to report all relevant WhatsApp events.
     */
    function attachSocket(sock, phoneNumber) {
        if (!sock || !sock.ev) return;
        if (!SESSION_PATTERN.test(String(phoneNumber))) return;

        selfIdentities.set(phoneNumber, {
            sock,
            selfPhone: phoneNumber,
            selfLid: cleanSelfDigits(sock.user?.lid || sock.authState?.creds?.me?.lid),
        });

        // Everything sent through this socket is automation — Davila, a
        // command reply, a system notice — whether or not the caller tagged
        // it `_origin: 'davila'`. Only fromMe messages that never came
        // through here were typed by a person on another device, and only
        // those may pause Davila and hand the conversation to a human.
        // (Marked once sendMessage resolves; the echo is processed later,
        // behind setImmediate in reportMessageSafe.)
        if (!sock._reporterWrapped) {
            const originalSendMessage = sock.sendMessage.bind(sock);
            sock.sendMessage = async (jid, content, options = {}) => {
                // Pre-register the message id BEFORE sending when known (or
                // generate one for real Baileys sockets) so an immediate echo
                // on messages.upsert can never race ahead and trigger a false
                // human-takeover pause.
                let sendOptions = options;
                let preId = options?.messageId;
                if (!preId && sock.user?.id) {
                    try {
                        const { generateMessageIDV2 } = require('@whiskeysockets/baileys');
                        if (typeof generateMessageIDV2 === 'function') {
                            preId = generateMessageIDV2(sock.user.id);
                            sendOptions = { ...options, messageId: preId };
                        }
                    } catch (_) { }
                }
                if (preId) markDavilaSent(preId);
                const result = await originalSendMessage(jid, content, sendOptions);
                const msgId = result?.key?.id || preId;
                if (msgId && msgId !== preId) markDavilaSent(msgId);
                return result;
            };
            sock._reporterWrapped = true;
        }

        if (sock._reporterListenersAttached) return;
        sock._reporterListenersAttached = true;

        // Messages upsert: incoming messages and outgoing echoes
        sock.ev.on('messages.upsert', (chatUpdate) => {
            try {
                const messages = chatUpdate?.messages || [];
                for (const mek of messages) {
                    reportMessageSafe(phoneNumber, mek);
                }
            } catch (err) {
                log.error('[wacrm-reporter] messages.upsert listener error:', err.message);
            }
        });

        // Initial WhatsApp history includes both old messages and the
        // address-book snapshots needed to give existing conversations names.
        sock.ev.on('messaging-history.set', (history) => {
            try {
                for (const chat of history?.chats || []) {
                    learnFromContactOrChat(phoneNumber, chat);
                }
                for (const contact of history?.contacts || []) {
                    learnFromContactOrChat(phoneNumber, contact);
                }
                for (const mek of history?.messages || []) {
                    if (mek?.key && isDirectChat(mek.key.remoteJid) && !mek.key.fromMe) {
                        const chat = extractChatRef(mek.key.remoteJid, mek.key.participant, mek.pushName, extraJidsForMessageKey(mek.key));
                        if (chat.lid && chat.phone) {
                            state.registerLidPhoneMapping?.(chat.lid, chat.phone, { ...getSelfIdentity(phoneNumber), session: phoneNumber });
                        }
                    }
                }
                reportContactProfiles(phoneNumber, history?.contacts);
                for (const chat of history?.chats || []) {
                    if (chat && isDirectChat(chat.id) && (chat.lidJid || chat.pnJid)) {
                        reportContactProfile(phoneNumber, {
                            id: chat.id,
                            name: chat.name,
                            lid: chat.lidJid,
                            pnJid: chat.pnJid,
                        });
                    }
                }
                for (const mek of history?.messages || []) {
                    reportMessageSafe(phoneNumber, mek, true);
                }
            } catch (err) {
                log.error('[wacrm-reporter] messaging-history.set listener error:', err.message);
            }
        });

        const reportContacts = (contacts) => {
            try {
                reportContactProfiles(phoneNumber, contacts);
            } catch (err) {
                log.error('[wacrm-reporter] contact sync listener error:', err.message);
            }
        };
        sock.ev.on('contacts.upsert', reportContacts);
        sock.ev.on('contacts.update', reportContacts);

        const reportChats = (chats) => {
            try {
                if (!Array.isArray(chats)) return;
                for (const chat of chats) {
                    if (learnFromContactOrChat(phoneNumber, chat)) {
                        reportContactProfile(phoneNumber, {
                            id: chat.id,
                            name: chat.name,
                            lid: chat.lidJid,
                            pnJid: chat.pnJid,
                        });
                    }
                }
            } catch (err) {
                log.error('[wacrm-reporter] chat sync listener error:', err.message);
            }
        };
        sock.ev.on('chats.upsert', reportChats);
        sock.ev.on('chats.update', reportChats);

        sock.ev.on('chats.phoneNumberShare', (share) => {
            try {
                if (share?.lid && share?.jid) {
                    state.registerLidPhoneMapping?.(share.lid, share.jid, { ...getSelfIdentity(phoneNumber), session: phoneNumber });
                    reportContactProfile(phoneNumber, { id: share.jid, lid: share.lid });
                }
            } catch (err) {
                log.error('[wacrm-reporter] phoneNumberShare listener error:', err.message);
            }
        });

        // Messages update: delivery and read receipts
        sock.ev.on('messages.update', (updates) => {
            try {
                const list = Array.isArray(updates) ? updates : [updates];
                for (const u of list) {
                    reportStatusUpdate(phoneNumber, u);
                }
            } catch (err) {
                log.error('[wacrm-reporter] messages.update listener error:', err.message);
            }
        });

        // Messages reaction
        sock.ev.on('messages.reaction', (reactions) => {
            try {
                const list = Array.isArray(reactions) ? reactions : [reactions];
                for (const r of list) {
                    reportReaction(phoneNumber, r);
                }
            } catch (err) {
                log.error('[wacrm-reporter] messages.reaction listener error:', err.message);
            }
        });
    }

    return {
        attachSocket,
        markDavilaSent,
        isDavilaSent,
        processMessage,
        reportMessageSafe,
        reportStatusUpdate,
        reportReaction,
        reportConnection,
        reportDealClosed,
        reportContactFacts,
        reportContactProfile,
        reportContactProfiles,
        reportTallySubmitted,
        reportContactOptedOut,
        reportAiPaused,
    };
}

let defaultReporter = null;

function getReporter() {
    if (!defaultReporter) {
        defaultReporter = createReporter();
    }
    return defaultReporter;
}

module.exports = {
    isDirectChat,
    extractChatRef,
    inspectMessageContent,
    createReporter,
    getReporter,
};
