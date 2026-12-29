const settings = require('../settings');

const digits = (value) => String(value || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '');

/**
 * Who receives a session's owner alerts (hot leads, handoffs, opt-outs).
 * They carry customer details, so they stay with the business that owns the
 * session: under wacrm each linked number is its own account and gets its
 * "message yourself" chat. A standalone bot uses OWNER_NUMBER when set.
 * Returns null when there is nowhere safe to send.
 */
function ownerAlertJid(sock, activeSettings = settings, env = process.env) {
    const crm = Boolean(String(env.MBOWAZAP_SECRET || env.MBOWAZAP_SHARED_SECRET || '').trim());
    const configured = crm ? '' : digits(activeSettings?.ownerNumber);
    const number = configured || digits(sock?.user?.id);
    return number ? `${number}@s.whatsapp.net` : null;
}

module.exports = { ownerAlertJid };
