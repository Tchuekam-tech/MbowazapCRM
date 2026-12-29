const settings = require('../settings');

async function ownerCommand(sock, chatId, message = null) {
    // With no OWNER_NUMBER, the owner's contact is the linked number itself.
    const cleanDigits = String(settings.ownerNumber || sock.user?.id?.split(':')[0] || '')
        .replace(/[^0-9]/g, '');
    const displayName = settings.botOwner || 'Tchuek Bot Owner';
    const vcard =
        `BEGIN:VCARD\n` +
        `VERSION:3.0\n` +
        `FN:${displayName}\n` +
        `TEL;type=CELL;type=VOICE;waid=${cleanDigits}:+${cleanDigits}\n` +
        `END:VCARD`;

    await sock.sendMessage(
        chatId,
        {
            contacts: { displayName, contacts: [{ vcard }] },
        },
        message ? { quoted: message } : undefined
    );
}

module.exports = ownerCommand;
