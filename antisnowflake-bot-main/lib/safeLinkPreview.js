/**
 * Link previews for outgoing text, in place of Baileys' default fetcher.
 * That one requests whatever URL a message mentions, and the page's
 * og:image, from inside the gateway's network, and sends what it finds to
 * the chat. This one only touches public addresses.
 */

const { getLinkPreview } = require('link-preview-js');
const { isPublicHttpUrl } = require('./netGuard');

const TIMEOUT_MS = 3000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

async function fetchThumbnail(imageUrl) {
    const axios = require('axios');
    const sharp = require('sharp');
    const res = await axios.get(imageUrl, {
        responseType: 'arraybuffer',
        timeout: TIMEOUT_MS,
        maxRedirects: 0,
        maxContentLength: MAX_IMAGE_BYTES,
    });
    return sharp(res.data).resize(192).jpeg({ quality: 70 }).toBuffer();
}

const defaultDeps = { isPublic: isPublicHttpUrl, getLinkPreview, fetchThumbnail };

/** Baileys' `getUrlInfo` contract: preview fields for `text`, or undefined. */
async function getSafeUrlInfo(text, deps = defaultDeps) {
    const link = /^https?:\/\//i.test(text) ? text : `https://${text}`;
    if (!(await deps.isPublic(link))) return undefined;
    const info = await deps.getLinkPreview(link, {
        timeout: TIMEOUT_MS,
        followRedirects: 'manual',
        // Redirects only within the host that was just checked.
        handleRedirects: (from, to) => new URL(from).hostname === new URL(to, from).hostname,
    });
    if (!info?.title) return undefined;
    const preview = {
        'canonical-url': info.url,
        'matched-text': text,
        title: info.title,
        description: info.description,
    };
    const image = info.images?.[0];
    if (image && (await deps.isPublic(image))) {
        try {
            preview.jpegThumbnail = await deps.fetchThumbnail(image);
        } catch (_) {
            // A preview without a picture is fine.
        }
    }
    return preview;
}

module.exports = { getSafeUrlInfo };
