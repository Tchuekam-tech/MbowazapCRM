import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getMediaUrl, downloadMedia } from '@/lib/whatsapp/meta-api'
import { decrypt } from '@/lib/whatsapp/encryption'
import { META_ONLY_MESSAGE, whatsappProvider } from '@/lib/whatsapp/provider'
import { isMetaMediaCdnUrl } from '@/lib/safe-url'

const MEDIA_ID_RE = /^\d{1,64}$/
const MAX_PROXY_MEDIA_BYTES = 25 * 1024 * 1024 // 25 MB cap to avoid OOM

// Strict inline allowlist: never serve active web content (HTML, SVG, XML, JS) inline.
const SAFE_INLINE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'audio/mpeg',
  'audio/ogg',
  'audio/mp4',
  'audio/aac',
  'audio/amr',
  'audio/wav',
  'audio/webm',
  'video/mp4',
  'video/3gpp',
  'video/webm',
  'application/pdf',
])

export async function GET(
  request: Request,
  { params }: { params: Promise<{ mediaId: string }> }
) {
  try {
    const { mediaId } = await params

    if (!mediaId || !MEDIA_ID_RE.test(mediaId)) {
      return NextResponse.json(
        { error: 'Invalid media ID' },
        { status: 400 }
      )
    }

    const supabase = await createClient()

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      )
    }

    // Resolve the caller's account_id — whatsapp_config is one-per-
    // account post-multi-user, so a teammate fetching media for a
    // conversation in the shared inbox needs the account's config,
    // not their personal (non-existent) row.
    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id')
      .eq('user_id', user.id)
      .maybeSingle()
    const accountId = profile?.account_id as string | undefined
    if (!accountId) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 },
      )
    }

    // Fetch and decrypt WhatsApp config
    const { data: config, error: configError } = await supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', accountId)
      .single()

    if (configError || !config) {
      return NextResponse.json(
        { error: 'WhatsApp not configured' },
        { status: 400 }
      )
    }

    // Meta media ids only exist on the Cloud API; MboWazap media is
    // stored in chat-media and served by its own URL.
    if (whatsappProvider(config) === 'mbowazap') {
      return NextResponse.json({ error: META_ONLY_MESSAGE }, { status: 409 })
    }

    const accessToken = decrypt(config.access_token)

    // Get the download URL from Meta
    const mediaInfo = await getMediaUrl({ mediaId, accessToken })

    if (!isMetaMediaCdnUrl(mediaInfo.url)) {
      return NextResponse.json(
        { error: 'Unexpected media CDN host' },
        { status: 502 }
      )
    }

    if (mediaInfo.fileSize !== null && mediaInfo.fileSize > MAX_PROXY_MEDIA_BYTES) {
      return NextResponse.json(
        { error: 'Media file exceeds maximum proxy size' },
        { status: 413 }
      )
    }

    // Download the binary data (bounded)
    const { buffer, contentType } = await downloadMedia({
      downloadUrl: mediaInfo.url,
      accessToken,
      maxBytes: MAX_PROXY_MEDIA_BYTES,
    })

    const rawMime = (contentType || mediaInfo.mimeType || 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase()
    const safeInline = SAFE_INLINE_MIMES.has(rawMime)

    const headers: Record<string, string> = {
      'Content-Type': safeInline ? rawMime : 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=86400',
    }
    if (!safeInline) {
      headers['Content-Disposition'] = `attachment; filename="media-${mediaId}"`
    }

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers,
    })
  } catch (error) {
    console.error('Error in WhatsApp media GET:', error)
    return NextResponse.json(
      { error: 'Failed to fetch media' },
      { status: 500 }
    )
  }
}
