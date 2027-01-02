/**
 * Link previews for outgoing text, in place of Baileys' default fetcher.
 * That one requests whatever URL a message mentions, and the page's
 * og:image, from inside the gateway's network, and sends what it finds to
 * the chat. This one only touches public addresses.
 *
 * Whoever owns the page chooses its content, so it also reads a bounded
 * amount, in bounded time, and parses only the flat tags a preview is made
 * of: parsing a 100 KB page of nested tags kept the whole gateway busy for
 * minutes, and the library stops its timeout before reading the body.
 */

const { getPreviewFromContent } = require('link-preview-js');
const { isPublicHttpUrl } = require('./netGuard');

const TIMEOUT_MS = 3000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PAGE_BYTES = 1024 * 1024;
const MAX_TAGS = 300;

/** The start of a response body as text; the rest is never downloaded. */
async function readStart(res) {
    if (!res.body) return '';
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
        chunks.push(chunk);
        size += chunk.length;
        if (size >= MAX_PAGE_BYTES) break; // also cancels the download
    }
    return Buffer.concat(chunks).subarray(0, MAX_PAGE_BYTES).toString('utf8');
}

/** The title and the void tags previews read, with no nesting left. */
function flatPage(html) {
    const title = html.match(/<title[^<>]{0,200}>([^<]{0,500})/i)?.[1] ?? '';
    const tags = html.match(/<(?:meta|link|img)\b[^<>]{0,4000}>/gi) ?? [];
    return `<html><head><title>${title}</title>${tags.slice(0, MAX_TAGS).join('')}</head></html>`;
}

async function getLinkPreview(link, { timeout, handleRedirects, fetchImpl = fetch }) {
    const request = { redirect: 'manual', signal: AbortSignal.timeout(timeout) };
    let res = await fetchImpl(link, request);
    if (res.status > 300 && res.status < 309) {
        const next = new URL(res.headers.get('location') || '', link).href;
        if (!handleRedirects(link, next)) throw new Error('Redirect to another host');
        res = await fetchImpl(next, request);
    }
    const headers = Object.fromEntries(res.headers);
    const isPage = /^(text\/|application\/xhtml|$)/i.test(headers['content-type'] ?? '');
    const data = isPage ? flatPage(await readStart(res)) : '';
    if (!isPage) await res.body?.cancel();
    return getPreviewFromContent({ url: res.url || link, headers, data });
}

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

module.exports = { getSafeUrlInfo, getLinkPreview };
