import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { decrypt } from '@/lib/whatsapp/encryption';
import { mapWithConcurrency } from '@/lib/server/concurrency';
import { serverCache } from '@/lib/server/cache';
import {
  BufferApiError,
  createBufferClient,
  type VideoPublishMetadata,
} from '@/lib/marketing/buffer-client';
import {
  extractGrowthSlugFromPost,
  syncBufferForAccount,
} from '@/lib/marketing/buffer-sync';
import { loadVideoStudioReport } from '@/lib/marketing/video-analytics';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST /api/videos/publish
 * Publishes or schedules a video across one or more Buffer channels
 * (TikTok, Instagram Reels, YouTube Shorts/Video, Facebook Reels,
 * LinkedIn, X, Pinterest) with per-platform metadata, thumbnail frame
 * offset, and optional WhatsApp `/go/<slug>` CTA tracking.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole('agent');
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const channelIds = Array.isArray(body.channel_ids)
      ? body.channel_ids.filter(
          (id: unknown): id is string => typeof id === 'string' && id.trim().length > 0
        )
      : [];
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const mode =
      body.mode === 'shareNow' || body.mode === 'customScheduled'
        ? body.mode
        : 'addToQueue';
    const schedulingType =
      body.scheduling_type === 'notification' ? 'notification' : 'automatic';
    const dueAt = typeof body.due_at === 'string' && body.due_at.trim() ? body.due_at.trim() : undefined;

    if (channelIds.length === 0) {
      return NextResponse.json(
        { error: 'Select at least one Buffer channel for your video.' },
        { status: 400 }
      );
    }

    if (mode === 'customScheduled') {
      if (!dueAt || Number.isNaN(Date.parse(dueAt))) {
        return NextResponse.json(
          { error: 'Provide a valid ISO date/time when using Custom Schedule.' },
          { status: 400 }
        );
      }
    }

    const [{ data: integration }, { data: channels }] = await Promise.all([
      ctx.supabase
        .from('buffer_integrations')
        .select('api_key_encrypted, organization_id')
        .eq('account_id', ctx.accountId)
        .maybeSingle(),
      ctx.supabase
        .from('buffer_channels')
        .select('buffer_channel_id, service')
        .eq('account_id', ctx.accountId)
        .in('buffer_channel_id', channelIds.slice(0, 10)),
    ]);

    if (!integration?.api_key_encrypted || !integration.organization_id) {
      return NextResponse.json(
        { error: 'Connect your Buffer API key first.' },
        { status: 400 }
      );
    }

    // Resolve Buffer video asset ID from either saved library row or direct ID
    let bufferAssetId =
      typeof body.buffer_asset_id === 'string' ? body.buffer_asset_id.trim() : '';
    let videoUrl = typeof body.video_url === 'string' ? body.video_url.trim() : null;
    let thumbnailUrl: string | null = null;
    let videoTitle = typeof body.video_title === 'string' ? body.video_title.trim() : null;
    let thumbOffsetMs =
      typeof body.thumbnail_offset_ms === 'number' &&
      Number.isFinite(body.thumbnail_offset_ms) &&
      body.thumbnail_offset_ms >= 0
        ? Math.round(body.thumbnail_offset_ms)
        : undefined;
    let assetRowId: string | null = null;
    let assetStatus: string | null = null;

    if (typeof body.asset_id === 'string' && body.asset_id.trim()) {
      const { data: assetRow } = await ctx.supabase
        .from('buffer_video_assets')
        .select('*')
        .eq('account_id', ctx.accountId)
        .eq('id', body.asset_id.trim())
        .maybeSingle();

      if (!assetRow?.buffer_asset_id) {
        return NextResponse.json(
          { error: 'Selected video asset was not found or has no Buffer asset ID.' },
          { status: 404 }
        );
      }
      assetRowId = String(assetRow.id);
      assetStatus = String(assetRow.buffer_status ?? 'ready');
      bufferAssetId = String(assetRow.buffer_asset_id);
      if (!videoUrl && assetRow.source_url) videoUrl = String(assetRow.source_url);
      if (assetRow.thumbnail_url) thumbnailUrl = String(assetRow.thumbnail_url);
      if (!videoTitle && assetRow.title) videoTitle = String(assetRow.title);
      if (thumbOffsetMs === undefined && typeof assetRow.thumbnail_offset_ms === 'number') {
        thumbOffsetMs = assetRow.thumbnail_offset_ms;
      }
    }

    if (!bufferAssetId) {
      return NextResponse.json(
        { error: 'Upload or select a video asset before publishing.' },
        { status: 400 }
      );
    }

    const apiKey = decrypt(integration.api_key_encrypted as string);
    const client = createBufferClient({ apiKey });

    // If the asset was still processing in Buffer (e.g. async URL import), re-check before createPost
    if (assetRowId && assetStatus === 'processing') {
      const latestStatus = await client
        .getAssetStatus(integration.organization_id as string, bufferAssetId)
        .catch(() => 'processing' as const);
      if (latestStatus !== 'processing') {
        await ctx.supabase
          .from('buffer_video_assets')
          .update({ buffer_status: latestStatus })
          .eq('account_id', ctx.accountId)
          .eq('id', assetRowId);
      }
      if (latestStatus === 'processing') {
        return NextResponse.json(
          {
            error:
              'Buffer is still processing this video. Wait a few seconds and try publishing again.',
          },
          { status: 409 }
        );
      }
      if (latestStatus === 'failed') {
        return NextResponse.json(
          { error: 'Buffer could not process this video asset. Please upload the clip again.' },
          { status: 422 }
        );
      }
    }
    const serviceByChannel = new Map(
      ((channels ?? []) as Array<{ buffer_channel_id: string; service: string }>).map((c) => [
        c.buffer_channel_id,
        c.service,
      ])
    );

    const metadata =
      body.metadata && typeof body.metadata === 'object'
        ? (body.metadata as VideoPublishMetadata)
        : undefined;

    const results = await mapWithConcurrency(
      channelIds.slice(0, 10),
      3,
      async (channelId: string) => {
        const service = serviceByChannel.get(channelId) ?? 'social';
        // Ensure required per-platform metadata is always populated accurately
        // even when multi-posting across YouTube, Facebook, Instagram, and TikTok.
        let channelMeta: VideoPublishMetadata | undefined = metadata;
        if (service === 'youtube') {
          channelMeta = {
            ...metadata,
            youtube: {
              title:
                metadata?.youtube?.title?.trim() ||
                videoTitle ||
                text.slice(0, 95) ||
                'New Video',
              type: metadata?.youtube?.type ?? 'short',
              categoryId: metadata?.youtube?.categoryId || '22',
              privacy: metadata?.youtube?.privacy ?? 'public',
              madeForKids: Boolean(metadata?.youtube?.madeForKids),
              notifySubscribers: metadata?.youtube?.notifySubscribers ?? true,
              embeddable: metadata?.youtube?.embeddable ?? true,
            },
          };
        } else if (service === 'facebook') {
          channelMeta = {
            ...metadata,
            facebook: {
              type: metadata?.facebook?.type ?? 'reel',
              firstComment:
                metadata?.facebook?.type === 'post'
                  ? metadata?.facebook?.firstComment
                  : undefined,
            },
          };
        } else if (service === 'instagram') {
          channelMeta = {
            ...metadata,
            instagram: {
              type: metadata?.instagram?.type ?? 'reel',
              shouldShareToFeed: metadata?.instagram?.shouldShareToFeed !== false,
              firstComment:
                metadata?.instagram?.type !== 'story'
                  ? metadata?.instagram?.firstComment
                  : undefined,
            },
          };
        }

        try {
          const created = await client.createPost({
            channelId,
            text,
            mode,
            schedulingType,
            dueAt,
            service,
            videoAsset: {
              id: bufferAssetId,
              thumbnailOffsetMs: thumbOffsetMs,
            },
            metadata: channelMeta,
          });
          return {
            channelId,
            service,
            ok: true as const,
            postId: created.id,
            dueAt: created.dueAt ?? dueAt ?? null,
            schedulingType: created.schedulingType ?? schedulingType,
            status:
              created.status?.toLowerCase() ||
              (mode === 'shareNow' ? 'sent' : 'scheduled'),
          };
        } catch (err) {
          return {
            channelId,
            service,
            ok: false as const,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }
    );

    const succeededRows = results.filter((r) => r.ok);
    if (succeededRows.length === 0) {
      return NextResponse.json(
        {
          error:
            results[0]?.error ||
            'Buffer could not schedule or publish this video to the selected channel(s).',
          results,
        },
        { status: 502 }
      );
    }

    // Persist newly created video posts immediately with media_type='video'
    const nowIso = new Date().toISOString();
    const growthSlug = extractGrowthSlugFromPost(text);
    const localRows = succeededRows.map((r) => {
      const format =
        r.service === 'youtube'
          ? metadata?.youtube?.type ?? 'short'
          : r.service === 'instagram'
            ? metadata?.instagram?.type ?? 'reel'
            : r.service === 'facebook'
              ? metadata?.facebook?.type ?? 'reel'
              : 'post';
      return {
        account_id: ctx.accountId,
        buffer_post_id: r.postId,
        buffer_channel_id: r.channelId,
        service: r.service,
        status: r.status,
        text_content: text.slice(0, 4000),
        due_at: r.dueAt,
        sent_at: mode === 'shareNow' ? nowIso : null,
        media_type: 'video',
        video_asset_id: bufferAssetId,
        video_url: videoUrl,
        ...(thumbnailUrl ? { thumbnail_url: thumbnailUrl } : {}),
        thumbnail_offset_ms: thumbOffsetMs ?? null,
        video_title:
          (r.service === 'youtube' ? metadata?.youtube?.title : null) ||
          videoTitle,
        post_format: format,
        linked_growth_slug: growthSlug,
        synced_at: nowIso,
      };
    });

    const admin = supabaseAdmin();
    await admin
      .from('buffer_posts')
      .upsert(localRows, { onConflict: 'account_id,buffer_post_id' });

    await syncBufferForAccount(admin, ctx.accountId, { plainApiKey: apiKey }).catch(
      () => {}
    );
    serverCache.invalidatePrefix(`marketing:videos:${ctx.accountId}`);
    serverCache.invalidatePrefix(`marketing:presence:${ctx.accountId}`);

    const report = await loadVideoStudioReport(admin, ctx.accountId);
    return NextResponse.json({
      ok: true,
      succeeded: succeededRows.length,
      failed: results.length - succeededRows.length,
      results,
      report,
    });
  } catch (err) {
    if (err instanceof BufferApiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 502 });
    }
    return toErrorResponse(err);
  }
}
