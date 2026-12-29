import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { decrypt } from '@/lib/whatsapp/encryption';
import { serverCache } from '@/lib/server/cache';
import { isDeliverableUrl } from '@/lib/webhooks/ssrf';
import { BufferApiError, createBufferClient } from '@/lib/marketing/buffer-client';

export const dynamic = 'force-dynamic';
export const maxDuration = 180;

const ALLOWED_VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'm4v', 'avi', 'webm']);
const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/x-m4v',
  'video/x-msvideo',
  'video/avi',
  'video/webm',
  'application/octet-stream',
]);
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB Buffer single-request Tus ceiling

function extractExtension(filename: string): string {
  const clean = filename.split('?')[0]?.split('#')[0] ?? '';
  const idx = clean.lastIndexOf('.');
  return idx > 0 ? clean.slice(idx + 1).toLowerCase() : '';
}

function inferFilenameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const seg = parsed.pathname.split('/').filter(Boolean).pop() ?? 'video.mp4';
    const ext = extractExtension(seg);
    return ALLOWED_VIDEO_EXTENSIONS.has(ext) ? seg : `${seg.slice(0, 40) || 'video'}.mp4`;
  } catch {
    return 'video.mp4';
  }
}

function decodeHeaderValue(raw: string | null): string {
  if (!raw) return '';
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

/**
 * GET /api/videos/upload?assetId=<uuid>
 * Polls Buffer's processing status for an asset currently in `processing`.
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await getCurrentAccount();
    const assetId = request.nextUrl.searchParams.get('assetId')?.trim();
    if (!assetId) {
      return NextResponse.json({ error: 'assetId query param is required' }, { status: 400 });
    }

    const [{ data: asset }, { data: integration }] = await Promise.all([
      ctx.supabase
        .from('buffer_video_assets')
        .select('*')
        .eq('account_id', ctx.accountId)
        .eq('id', assetId)
        .maybeSingle(),
      ctx.supabase
        .from('buffer_integrations')
        .select('api_key_encrypted, organization_id')
        .eq('account_id', ctx.accountId)
        .maybeSingle(),
    ]);

    if (!asset) {
      return NextResponse.json({ error: 'Video asset not found' }, { status: 404 });
    }
    if (!asset.buffer_asset_id || !integration?.api_key_encrypted) {
      return NextResponse.json({ asset });
    }

    if (asset.buffer_status === 'processing') {
      const apiKey = decrypt(integration.api_key_encrypted as string);
      const client = createBufferClient({ apiKey });
      const status = await client.getAssetStatus(
        integration.organization_id as string,
        asset.buffer_asset_id as string
      );
      if (status !== asset.buffer_status) {
        const { data: updated } = await ctx.supabase
          .from('buffer_video_assets')
          .update({ buffer_status: status })
          .eq('account_id', ctx.accountId)
          .eq('id', assetId)
          .select('*')
          .single();
        serverCache.invalidatePrefix(`marketing:videos:${ctx.accountId}`);
        return NextResponse.json({ asset: updated ?? { ...asset, buffer_status: status } });
      }
    }

    return NextResponse.json({ asset });
  } catch (err) {
    if (err instanceof BufferApiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 502 });
    }
    return toErrorResponse(err);
  }
}

/**
 * POST /api/videos/upload
 * Accepts:
 *   1. Raw binary video stream (`Content-Type: video/*` or `application/octet-stream`
 *      with `X-Video-Filename` + `Content-Length`) — zero-copy streamed straight to
 *      Buffer's Tus 1.0.0 upload endpoint so large clips never spike container memory.
 *   2. `multipart/form-data` with a local MP4/MOV/M4V/AVI/WEBM file.
 *   3. `application/json` with `{ url, title, filename, thumbnail_offset_ms, duration_seconds }`
 *      ingested by Buffer's `/uploads/url` service after SSRF validation.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole('agent');

    const { data: integration } = await ctx.supabase
      .from('buffer_integrations')
      .select('api_key_encrypted, organization_id')
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (!integration?.api_key_encrypted || !integration.organization_id) {
      return NextResponse.json(
        { error: 'Connect your Buffer API key before uploading videos.' },
        { status: 400 }
      );
    }

    const apiKey = decrypt(integration.api_key_encrypted as string);
    const orgId = integration.organization_id as string;
    const client = createBufferClient({ apiKey });

    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    const mimeBase = contentType.split(';')[0]?.trim() || '';

    // Mode A1: Raw binary streaming upload (preferred by browser composer for real progress & low RAM)
    if (
      mimeBase.startsWith('video/') ||
      mimeBase === 'application/octet-stream' ||
      request.headers.has('x-video-filename')
    ) {
      const filename = decodeHeaderValue(request.headers.get('x-video-filename')) || 'video.mp4';
      const ext = extractExtension(filename);
      if (
        !ALLOWED_VIDEO_EXTENSIONS.has(ext) &&
        !ALLOWED_VIDEO_MIMES.has(mimeBase)
      ) {
        return NextResponse.json(
          { error: 'Unsupported video format. Buffer supports MP4, MOV, M4V, AVI, and WebM files.' },
          { status: 400 }
        );
      }

      const contentLengthHeader =
        request.headers.get('x-video-size') || request.headers.get('content-length');
      const declaredSize = contentLengthHeader ? Number(contentLengthHeader) : NaN;
      if (Number.isFinite(declaredSize) && (declaredSize <= 0 || declaredSize > MAX_UPLOAD_BYTES)) {
        return NextResponse.json(
          {
            error:
              'Video must be between 1 byte and 100 MB for direct upload. Use Import URL for larger hosted videos.',
          },
          { status: 400 }
        );
      }

      const titleHeader = decodeHeaderValue(request.headers.get('x-video-title'));
      const title =
        (titleHeader || filename.replace(/\.[^.]+$/, '') || 'Untitled Video').slice(0, 140);
      const thumbOffsetRaw = Number(request.headers.get('x-video-thumbnail-offset-ms') ?? 0);
      const thumbnailOffsetMs =
        Number.isFinite(thumbOffsetRaw) && thumbOffsetRaw >= 0
          ? Math.round(thumbOffsetRaw)
          : 0;
      const durationRaw = Number(request.headers.get('x-video-duration-seconds') ?? 0);
      const declaredDuration =
        Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw) : null;

      const resolvedMime =
        mimeBase.startsWith('video/') ? mimeBase : ext === 'mov' ? 'video/quicktime' : 'video/mp4';

      let uploaded;
      let finalSizeBytes: number;
      if (request.body && Number.isFinite(declaredSize) && declaredSize > 0) {
        finalSizeBytes = Math.round(declaredSize);
        uploaded = await client.uploadVideoFile({
          stream: request.body,
          byteLength: finalSizeBytes,
          filename,
          organizationId: orgId,
          mimeType: resolvedMime,
        });
      } else {
        const bytes = new Uint8Array(await request.arrayBuffer());
        finalSizeBytes = bytes.byteLength;
        if (finalSizeBytes <= 0 || finalSizeBytes > MAX_UPLOAD_BYTES) {
          return NextResponse.json(
            {
              error:
                'Video must be between 1 byte and 100 MB for direct upload. Use Import URL for larger hosted videos.',
            },
            { status: 400 }
          );
        }
        uploaded = await client.uploadVideoFile({
          bytes,
          byteLength: finalSizeBytes,
          filename,
          organizationId: orgId,
          mimeType: resolvedMime,
        });
      }

      const { data: assetRow, error: insErr } = await ctx.supabase
        .from('buffer_video_assets')
        .insert({
          account_id: ctx.accountId,
          user_id: ctx.userId,
          title,
          filename,
          mime_type: uploaded.mimeType || resolvedMime,
          file_size_bytes: uploaded.size ?? finalSizeBytes,
          duration_seconds: declaredDuration ?? uploaded.durationSeconds ?? null,
          source_url: uploaded.source ?? null,
          thumbnail_url: uploaded.thumbnail ?? null,
          thumbnail_offset_ms: thumbnailOffsetMs,
          buffer_asset_id: uploaded.id,
          buffer_status: uploaded.status,
        })
        .select('*')
        .single();

      if (insErr) throw insErr;

      serverCache.invalidatePrefix(`marketing:videos:${ctx.accountId}`);
      return NextResponse.json({ ok: true, asset: assetRow }, { status: 201 });
    }

    // Mode A2: Direct local file upload via multipart/form-data
    if (contentType.includes('multipart/form-data')) {
      let formData: FormData;
      try {
        formData = await request.formData();
      } catch (parseErr) {
        console.error('[videos/upload] multipart parse failed:', parseErr);
        return NextResponse.json(
          {
            error:
              'Could not read the uploaded video stream (connection interrupted or payload exceeded server limit). Please retry.',
          },
          { status: 400 }
        );
      }

      const file = formData.get('file');
      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: 'Attach a video file (MP4, MOV, M4V, AVI, or WebM).' },
          { status: 400 }
        );
      }

      const ext = extractExtension(file.name);
      if (
        !ALLOWED_VIDEO_EXTENSIONS.has(ext) &&
        !ALLOWED_VIDEO_MIMES.has(file.type.toLowerCase())
      ) {
        return NextResponse.json(
          { error: 'Unsupported video format. Buffer supports MP4, MOV, M4V, AVI, and WebM files.' },
          { status: 400 }
        );
      }

      if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json(
          {
            error:
              'Video must be between 1 byte and 100 MB for direct upload. Use Import URL for larger hosted videos.',
          },
          { status: 400 }
        );
      }

      const titleRaw = formData.get('title');
      const title =
        typeof titleRaw === 'string' && titleRaw.trim()
          ? titleRaw.trim().slice(0, 140)
          : file.name.replace(/\.[^.]+$/, '').slice(0, 140) || 'Untitled Video';
      const thumbOffsetRaw = Number(formData.get('thumbnail_offset_ms') ?? 0);
      const thumbnailOffsetMs =
        Number.isFinite(thumbOffsetRaw) && thumbOffsetRaw >= 0
          ? Math.round(thumbOffsetRaw)
          : 0;
      const durationRaw = Number(formData.get('duration_seconds') ?? 0);
      const durationSeconds =
        Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw) : null;

      const bytes = new Uint8Array(await file.arrayBuffer());
      const uploaded = await client.uploadVideoFile({
        bytes,
        byteLength: bytes.byteLength,
        filename: file.name,
        organizationId: orgId,
        mimeType: file.type || 'video/mp4',
      });

      const { data: assetRow, error: insErr } = await ctx.supabase
        .from('buffer_video_assets')
        .insert({
          account_id: ctx.accountId,
          user_id: ctx.userId,
          title,
          filename: file.name,
          mime_type: uploaded.mimeType || file.type || 'video/mp4',
          file_size_bytes: uploaded.size ?? file.size,
          duration_seconds: durationSeconds ?? uploaded.durationSeconds ?? null,
          source_url: uploaded.source ?? null,
          thumbnail_url: uploaded.thumbnail ?? null,
          thumbnail_offset_ms: thumbnailOffsetMs,
          buffer_asset_id: uploaded.id,
          buffer_status: uploaded.status,
        })
        .select('*')
        .single();

      if (insErr) throw insErr;

      serverCache.invalidatePrefix(`marketing:videos:${ctx.accountId}`);
      return NextResponse.json({ ok: true, asset: assetRow }, { status: 201 });
    }

    // Mode B: Import from public HTTPS video URL (application/json)
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid upload payload' }, { status: 400 });
    }

    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    if (!rawUrl || !/^https:\/\//i.test(rawUrl)) {
      return NextResponse.json(
        { error: 'Provide a valid public HTTPS video URL (MP4, MOV, M4V, AVI, or WebM).' },
        { status: 400 }
      );
    }

    // Reject streaming/social webpage links that return HTML instead of a raw video file
    try {
      const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
      const webpageHosts = [
        'youtu.be',
        'youtube.com',
        'm.youtube.com',
        'tiktok.com',
        'vm.tiktok.com',
        'instagram.com',
        'facebook.com',
        'fb.watch',
        'vimeo.com',
      ];
      if (webpageHosts.some((h) => host === h || host.endsWith(`.${h}`))) {
        return NextResponse.json(
          {
            error:
              'YouTube, TikTok, Instagram, and Vimeo watch links are web pages, not direct video files. Paste a direct .mp4/.mov/.m4v file URL or download the clip and use the "Upload File" tab.',
          },
          { status: 400 }
        );
      }
    } catch {
      return NextResponse.json({ error: 'Invalid video URL format.' }, { status: 400 });
    }

    const deliverable = await isDeliverableUrl(rawUrl);
    if (!deliverable) {
      return NextResponse.json(
        { error: 'Video URL must resolve to a publicly accessible HTTPS host.' },
        { status: 400 }
      );
    }

    const filename =
      typeof body.filename === 'string' && body.filename.trim()
        ? body.filename.trim().slice(0, 120)
        : inferFilenameFromUrl(rawUrl);
    const title =
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 140)
        : filename.replace(/\.[^.]+$/, '').slice(0, 140) || 'Imported Video';
    const thumbOffsetRaw = Number(body.thumbnail_offset_ms ?? 0);
    const thumbnailOffsetMs =
      Number.isFinite(thumbOffsetRaw) && thumbOffsetRaw >= 0
        ? Math.round(thumbOffsetRaw)
        : 0;
    const durationRaw = Number(body.duration_seconds ?? 0);
    const durationSeconds =
      Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw) : null;

    const uploaded = await client.uploadVideoFromUrl({
      url: rawUrl,
      filename,
      organizationId: orgId,
    });

    const { data: assetRow, error: insErr } = await ctx.supabase
      .from('buffer_video_assets')
      .insert({
        account_id: ctx.accountId,
        user_id: ctx.userId,
        title,
        filename,
        mime_type: uploaded.mimeType || 'video/mp4',
        file_size_bytes: uploaded.size ?? 0,
        duration_seconds: durationSeconds ?? uploaded.durationSeconds ?? null,
        source_url: uploaded.source ?? rawUrl,
        thumbnail_url: uploaded.thumbnail ?? null,
        thumbnail_offset_ms: thumbnailOffsetMs,
        buffer_asset_id: uploaded.id,
        buffer_status: uploaded.status,
      })
      .select('*')
      .single();

    if (insErr) throw insErr;

    serverCache.invalidatePrefix(`marketing:videos:${ctx.accountId}`);
    return NextResponse.json({ ok: true, asset: assetRow }, { status: 201 });
  } catch (err) {
    if (err instanceof BufferApiError) {
      const status =
        err.code === 'unauthorized'
          ? 400
          : err.code === 'rate_limited'
            ? 429
            : err.code === 'timeout'
              ? 504
              : err.httpStatus && err.httpStatus >= 400 && err.httpStatus < 500
                ? 422
                : 502;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }
    console.error('[videos/upload] unexpected error:', err);
    return toErrorResponse(err);
  }
}

/**
 * DELETE /api/videos/upload?id=<uuid>
 * Removes a video asset entry from the CRM library.
 */
export async function DELETE(request: NextRequest) {
  try {
    const ctx = await requireRole('agent');
    const id = request.nextUrl.searchParams.get('id')?.trim();
    if (!id) {
      return NextResponse.json({ error: 'id query param is required' }, { status: 400 });
    }

    const { error } = await ctx.supabase
      .from('buffer_video_assets')
      .delete()
      .eq('account_id', ctx.accountId)
      .eq('id', id);

    if (error) throw error;

    serverCache.invalidatePrefix(`marketing:videos:${ctx.accountId}`);
    return NextResponse.json({ ok: true, deleted: id });
  } catch (err) {
    return toErrorResponse(err);
  }
}
