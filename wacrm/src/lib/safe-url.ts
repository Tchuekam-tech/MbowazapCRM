// ============================================================
// Shared URL validation helpers for client & server.
// ============================================================

/**
 * Returns `rawUrl` if it is a safe navigable/downloadable URL
 * (`https:`, `http:`, `blob:`, or a same-origin relative path `/...`),
 * otherwise returns `null` (blocking `javascript:`, `data:`, `vbscript:`,
 * protocol-relative `//evil.com`, etc.).
 */
export function safeExternalUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Same-origin relative paths (forbid protocol-relative `//host/...` and `/\...`).
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return null;
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'blob:'
    ) {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Strict check for URLs suitable for server-side media dispatch (`http:` / `https:` only).
 */
export function isHttpOrHttpsUrl(rawUrl: string | null | undefined): boolean {
  if (typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const META_MEDIA_CDN_SUFFIXES = [
  '.fbsbx.com',
  '.whatsapp.net',
  '.fbcdn.net',
  '.facebook.com',
];

/**
 * Verifies that a media download URL returned by Meta Graph API is HTTPS
 * and points to an authentic Meta/WhatsApp CDN hostname before we forward
 * the tenant's `Authorization: Bearer` token to it.
 */
export function isMetaMediaCdnUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return META_MEDIA_CDN_SUFFIXES.some(
      (suffix) => host === suffix.slice(1) || host.endsWith(suffix),
    );
  } catch {
    return false;
  }
}
