/**
 * Media type from the first bytes, for the formats the bot handles.
 *
 * Customers choose these bytes, so this reads a fixed prefix and never
 * walks the file: the parser it replaces (file-type 16) looped forever on
 * a malformed ASF header, and one such "image" froze every business on
 * the gateway (GHSA-5v7r-6r5c-r473).
 */
const starts = (buf, bytes, at = 0) => bytes.every((b, i) => buf[at + i] === b);
const ascii = (buf, from, to) => buf.toString('latin1', from, to);

/** `{ ext, mime }`, or null when the format is not one of these. */
function detectFileType(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
    if (starts(buf, [0xff, 0xd8, 0xff])) return { ext: 'jpg', mime: 'image/jpeg' };
    if (starts(buf, [0x89, 0x50, 0x4e, 0x47])) return { ext: 'png', mime: 'image/png' };
    if (ascii(buf, 0, 4) === 'GIF8') return { ext: 'gif', mime: 'image/gif' };
    if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
    if (ascii(buf, 4, 8) === 'ftyp') return { ext: 'mp4', mime: 'video/mp4' };
    if (starts(buf, [0x1a, 0x45, 0xdf, 0xa3])) return { ext: 'webm', mime: 'video/webm' };
    return null;
}

module.exports = { detectFileType };
