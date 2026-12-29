const TTS_URL = 'https://translate.google.com/translate_tts';
const MAX_PART = 100; // characters the endpoint accepts per request

/** Split on spaces into pieces short enough to synthesize. */
function splitText(text) {
    const parts = [];
    let part = '';
    for (const word of text.split(/\s+/).filter(Boolean)) {
        for (let i = 0; i < word.length; i += MAX_PART) {
            const piece = word.slice(i, i + MAX_PART);
            if (part && part.length + 1 + piece.length > MAX_PART) {
                parts.push(part);
                part = '';
            }
            part = part ? `${part} ${piece}` : piece;
        }
    }
    if (part) parts.push(part);
    return parts;
}

/** MP3 speech for `text`: one request per piece, joined. */
async function synthesize(text, language) {
    const parts = splitText(text);
    const audio = [];
    for (const [idx, part] of parts.entries()) {
        const query = new URLSearchParams({
            ie: 'UTF-8', q: part, tl: language, client: 'tw-ob',
            total: String(parts.length), idx: String(idx), textlen: String(part.length),
        });
        const res = await fetch(`${TTS_URL}?${query}`, {
            headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://translate.google.com/' },
            signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) throw new Error(`TTS request failed with HTTP ${res.status}`);
        audio.push(Buffer.from(await res.arrayBuffer()));
    }
    return Buffer.concat(audio);
}

async function ttsCommand(sock, chatId, text, message, language = 'en') {
    if (!text || !text.trim()) {
        await sock.sendMessage(chatId, { text: 'Please provide the text for TTS conversion.\nUsage: .tts <text>' }, { quoted: message });
        return;
    }

    try {
        await sock.sendMessage(chatId, {
            audio: await synthesize(text.trim(), language),
            mimetype: 'audio/mpeg',
        }, { quoted: message });
    } catch (err) {
        console.error('Error in ttsCommand:', err);
        await sock.sendMessage(chatId, { text: '❌ Error generating TTS audio.' }, { quoted: message });
    }
}

module.exports = ttsCommand;
module.exports.splitText = splitText;
