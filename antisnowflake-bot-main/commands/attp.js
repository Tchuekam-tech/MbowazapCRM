const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { writeExifImg, writeExifVid } = require('../lib/exif');

async function attpCommand(sock, chatId, message) {
    const userMessage = message.message.conversation || message.message.extendedTextMessage?.text || '';
    const text = userMessage.split(' ').slice(1).join(' ');

    if (!text) {
        await sock.sendMessage(chatId, { text: 'Please provide text after the .attp command.' }, { quoted: message });
        return;
    }

    try {
        const mp4Buffer = await renderBlinkingVideoWithFfmpeg(text);
        const webpPath = await writeExifVid(mp4Buffer, { packname: 'Knight Bot' });
        const webpBuffer = fs.readFileSync(webpPath);
        try { fs.unlinkSync(webpPath) } catch (_) {}
        await sock.sendMessage(chatId, { sticker: webpBuffer }, { quoted: message });
    } catch (error) {
        console.error('Error generating local sticker:', error);
        await sock.sendMessage(chatId, { text: 'Failed to generate the sticker locally.' }, { quoted: message });
    }
}

module.exports = attpCommand;
module.exports.blinkFilter = blinkFilter;
module.exports.renderBlinkingVideoWithFfmpeg = renderBlinkingVideoWithFfmpeg;

/**
 * The blinking-text filter. The text itself stays out of it: ffmpeg reads
 * it from `textFile`. Escaped into the filter, a quote ended the value, so
 * "C'est l'heure" came out empty and a customer could add drawtext options.
 */
function blinkFilter(textFile) {
    const quoted = (file) => `'${process.platform === 'win32' ? file.replace(/\\/g, '/').replace(':', '\\:') : file}'`;
    const fontPath = process.platform === 'win32'
        ? 'C:/Windows/Fonts/arialbd.ttf'
        : '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
    // Blink cycle length (seconds) and fast delay ~0.1s per color
    const cycle = 0.3;
    const draw = (color, enable) => `drawtext=fontfile=${quoted(fontPath)}:textfile=${quoted(textFile)}:expansion=none`
        + `:fontcolor=${color}:borderw=2:bordercolor=black@0.6:fontsize=56:x=(w-text_w)/2:y=(h-text_h)/2:enable='${enable}'`;
    return [
        draw('red', `lt(mod(t,${cycle}),0.1)`),
        draw('blue', `between(mod(t,${cycle}),0.1,0.2)`),
        draw('green', `gte(mod(t,${cycle}),0.2)`),
    ].join(',');
}

async function renderBlinkingVideoWithFfmpeg(text) {
    const dur = 1.8; // 6 cycles
    const textFile = path.join(os.tmpdir(), `attp_${crypto.randomBytes(8).toString('hex')}.txt`);
    await fs.promises.writeFile(textFile, text);
    const args = [
        '-y',
        '-f', 'lavfi',
        '-i', `color=c=black:s=512x512:d=${dur}:r=20`,
        '-vf', blinkFilter(textFile),
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart+frag_keyframe+empty_moov',
        '-t', String(dur),
        '-f', 'mp4',
        'pipe:1'
    ];
    try {
        return await new Promise((resolve, reject) => {
            const ff = spawn('ffmpeg', args);
            const chunks = [];
            const errors = [];
            ff.stdout.on('data', d => chunks.push(d));
            ff.stderr.on('data', e => errors.push(e));
            ff.on('error', reject);
            ff.on('close', code => {
                if (code === 0) return resolve(Buffer.concat(chunks));
                reject(new Error(Buffer.concat(errors).toString() || `ffmpeg exited with code ${code}`));
            });
        });
    } finally {
        await fs.promises.unlink(textFile).catch(() => {});
    }
}
