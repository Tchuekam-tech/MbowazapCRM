// ============================================================
// Buffer Account Connection & Omnichannel + Video Sync Service
//
// Encrypts the user's Buffer personal API key with AES-256-GCM,
// discovers organizations + social channels, syncs sent & scheduled
// posts with normalized engagement + video performance metrics,
// captures daily video performance snapshots for trend charts,
// and links any social post containing a MboWazap `/go/<slug>`
// Growth Link!
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { encrypt, decrypt } from '@/lib/whatsapp/encryption';
import { serverCache } from '@/lib/server/cache';
import {
  BufferApiError,
  createBufferClient,
  extractNormalizedPostMetrics,
  type BufferClientOptions,
} from './buffer-client';

const GROWTH_SLUG_IN_POST_RE = /\/go\/([a-z0-9][a-z0-9-_]{1,47})/i;

export function extractGrowthSlugFromPost(text: string): string | null {
  if (!text) return null;
  const m = GROWTH_SLUG_IN_POST_RE.exec(text);
  return m?.[1] ? m[1].toLowerCase() : null;
}

export interface SyncSummary {
  channelsSynced: number;
  postsSynced: number;
  videosSynced: number;
  insightsAvailable: boolean;
  organizationId: string;
  organizationName: string | null;
}

function invalidateBufferCaches(accountId: string) {
  serverCache.invalidatePrefix(`marketing:presence:${accountId}`);
  serverCache.invalidatePrefix(`marketing:videos:${accountId}`);
}

/**
 * Validates a new Buffer API key, encrypts it at rest, saves the
 * integration row, and runs an immediate full channel & post sync.
 */
export async function connectBufferAccount(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  rawApiKey: string,
  opts: {
    organizationId?: string;
    fetchImpl?: BufferClientOptions['fetchImpl'];
  } = {}
): Promise<SyncSummary> {
  const apiKey = rawApiKey.trim();
  const client = createBufferClient({ apiKey, fetchImpl: opts.fetchImpl });
  const accountInfo = await client.getAccount();

  if (accountInfo.organizations.length === 0) {
    throw new Error(
      'No Buffer organization found on this API key. Connect at least one channel in Buffer first.'
    );
  }

  const chosenOrg =
    (opts.organizationId
      ? accountInfo.organizations.find((o) => o.id === opts.organizationId)
      : null) ?? accountInfo.organizations[0]!;

  const encryptedKey = encrypt(apiKey);
  const nowIso = new Date().toISOString();

  const { error: upsertErr } = await db.from('buffer_integrations').upsert(
    {
      account_id: accountId,
      user_id: userId,
      api_key_encrypted: encryptedKey,
      buffer_account_id: accountInfo.id || null,
      buffer_account_email: accountInfo.email,
      buffer_account_name: accountInfo.name,
      organization_id: chosenOrg.id,
      organization_name: chosenOrg.name,
      organizations_json: accountInfo.organizations,
      status: 'connected',
      last_error: null,
      updated_at: nowIso,
    },
    { onConflict: 'account_id' }
  );

  if (upsertErr) throw upsertErr;

  return syncBufferForAccount(db, accountId, {
    plainApiKey: apiKey,
    fetchImpl: opts.fetchImpl,
  });
}

/**
 * Syncs all Buffer channels & recent posts/metrics for an account,
 * preserves Video Studio metadata on existing video posts, records
 * daily video metric snapshots, and computes per-channel aggregates.
 */
export async function syncBufferForAccount(
  db: SupabaseClient,
  accountId: string,
  opts: {
    plainApiKey?: string;
    organizationId?: string;
    fetchImpl?: BufferClientOptions['fetchImpl'];
  } = {}
): Promise<SyncSummary> {
  const { data: integration, error: intErr } = await db
    .from('buffer_integrations')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle();

  if (intErr || !integration) {
    throw new Error('Buffer integration is not connected for this account.');
  }

  const apiKey = opts.plainApiKey ?? decrypt(integration.api_key_encrypted as string);
  const orgId = opts.organizationId ?? (integration.organization_id as string);
  const client = createBufferClient({ apiKey, fetchImpl: opts.fetchImpl });

  try {
    const [channels, postsRes, existingVideosRes] = await Promise.all([
      client.getChannels(orgId),
      client.getPosts(orgId, { first: 80 }),
      db
        .from('buffer_posts')
        .select('buffer_post_id, media_type, video_asset_id, video_url, thumbnail_url, thumbnail_offset_ms, video_title, post_format')
        .eq('account_id', accountId)
        .eq('media_type', 'video'),
    ]);

    const existingVideoMap = new Map<
      string,
      {
        media_type: string;
        video_asset_id: string | null;
        video_url: string | null;
        thumbnail_url: string | null;
        thumbnail_offset_ms: number | null;
        video_title: string | null;
        post_format: string | null;
      }
    >();
    for (const row of (existingVideosRes.data ?? []) as Array<Record<string, unknown>>) {
      if (row.buffer_post_id) {
        existingVideoMap.set(String(row.buffer_post_id), {
          media_type: String(row.media_type ?? 'video'),
          video_asset_id: (row.video_asset_id as string | null) ?? null,
          video_url: (row.video_url as string | null) ?? null,
          thumbnail_url: (row.thumbnail_url as string | null) ?? null,
          thumbnail_offset_ms:
            typeof row.thumbnail_offset_ms === 'number' ? row.thumbnail_offset_ms : null,
          video_title: (row.video_title as string | null) ?? null,
          post_format: (row.post_format as string | null) ?? null,
        });
      }
    }

    const channelById = new Map(channels.map((c) => [c.id, c]));
    const nowIso = new Date().toISOString();
    const todayUtc = nowIso.slice(0, 10);

    // Per-channel stats accumulator
    const stats = new Map<
      string,
      {
        sent: number;
        scheduled: number;
        impressions: number;
        reach: number;
        engagements: number;
        clicks: number;
        lastPostAt: string | null;
      }
    >();
    const ensure = (cid: string) => {
      let s = stats.get(cid);
      if (!s) {
        s = {
          sent: 0,
          scheduled: 0,
          impressions: 0,
          reach: 0,
          engagements: 0,
          clicks: 0,
          lastPostAt: null,
        };
        stats.set(cid, s);
      }
      return s;
    };

    const videoSnapshotRows: Array<Record<string, unknown>> = [];
    let videosSynced = 0;

    const postRows = postsRes.posts.map((p) => {
      const ch = channelById.get(p.channelId);
      const service = ch?.service ?? 'social';
      const norm = extractNormalizedPostMetrics(p.metrics);
      const acc = ensure(p.channelId);

      const videoAsset = p.assets?.find((a) => a.kind === 'video') ?? null;
      const existingVid = existingVideoMap.get(p.id);
      const isVideoPlatform = service === 'tiktok' || service === 'youtube';
      const resolvedMediaType =
        p.mediaType === 'video' || videoAsset || existingVid || isVideoPlatform
          ? 'video'
          : p.mediaType ?? 'text';

      const isScheduled = p.status === 'scheduled' || p.status === 'buffer';

      if (isScheduled) {
        acc.scheduled += 1;
      } else {
        acc.sent += 1;
        acc.impressions += norm.impressions;
        acc.reach += norm.reach;
        acc.engagements += norm.totalEngagements;
        acc.clicks += norm.clicks;
        const ts = p.sentAt || p.dueAt;
        if (ts && (!acc.lastPostAt || ts > acc.lastPostAt)) {
          acc.lastPostAt = ts;
        }
      }

      if (resolvedMediaType === 'video') {
        videosSynced += 1;
        if (!isScheduled) {
          videoSnapshotRows.push({
            account_id: accountId,
            buffer_post_id: p.id,
            buffer_channel_id: p.channelId,
            service,
            video_views: norm.videoViews || norm.impressions,
            impressions: norm.impressions,
            reach: norm.reach,
            reactions: norm.reactions,
            comments: norm.comments,
            shares: norm.shares,
            saves: norm.saves,
            clicks: norm.clicks,
            total_engagements: norm.totalEngagements,
            completion_rate: norm.completionRate,
            captured_at: nowIso,
            captured_day: todayUtc,
          });
        }
      }

      return {
        account_id: accountId,
        buffer_post_id: p.id,
        buffer_channel_id: p.channelId,
        service,
        status: p.status,
        text_content: p.text.slice(0, 4000),
        due_at: p.dueAt,
        sent_at: p.sentAt,
        impressions: norm.impressions,
        reach: norm.reach,
        reactions: norm.reactions,
        comments: norm.comments,
        shares: norm.shares,
        saves: norm.saves,
        clicks: norm.clicks,
        total_engagements: norm.totalEngagements,
        video_views: norm.videoViews || (resolvedMediaType === 'video' ? norm.impressions : 0),
        watch_time_seconds: norm.watchTimeSeconds,
        completion_rate: norm.completionRate,
        media_type: resolvedMediaType,
        video_asset_id: videoAsset?.id ?? existingVid?.video_asset_id ?? null,
        video_url: videoAsset?.source ?? existingVid?.video_url ?? null,
        thumbnail_url: videoAsset?.thumbnail ?? existingVid?.thumbnail_url ?? null,
        thumbnail_offset_ms: existingVid?.thumbnail_offset_ms ?? null,
        video_title: existingVid?.video_title ?? null,
        post_format: existingVid?.post_format ?? null,
        metrics_updated_at: p.metricsUpdatedAt ?? (p.metrics.length > 0 ? nowIso : null),
        metrics_raw: p.metrics,
        linked_growth_slug: extractGrowthSlugFromPost(p.text),
        synced_at: nowIso,
      };
    });

    const channelRows = channels.map((c) => {
      const acc = stats.get(c.id);
      const denom = acc ? Math.max(acc.impressions, acc.reach) : 0;
      const engRate =
        acc && denom > 0
          ? Math.min(999999.99, Math.max(0, Math.round((acc.engagements / denom) * 10000) / 100))
          : 0;
      return {
        account_id: accountId,
        buffer_channel_id: c.id,
        organization_id: orgId,
        service: c.service,
        name: c.name,
        display_name: c.displayName,
        avatar_url: c.avatar,
        is_queue_paused: c.isQueuePaused,
        sent_posts_count: acc?.sent ?? 0,
        scheduled_posts_count: acc?.scheduled ?? 0,
        total_impressions: acc?.impressions ?? 0,
        total_reach: acc?.reach ?? 0,
        total_engagements: acc?.engagements ?? 0,
        total_clicks: acc?.clicks ?? 0,
        engagement_rate: engRate,
        last_post_at: acc?.lastPostAt ?? null,
        synced_at: nowIso,
      };
    });

    if (channelRows.length > 0) {
      const { error: chErr } = await db
        .from('buffer_channels')
        .upsert(channelRows, { onConflict: 'account_id,buffer_channel_id' });
      if (chErr) throw chErr;
    }

    if (postRows.length > 0) {
      const { error: pErr } = await db
        .from('buffer_posts')
        .upsert(postRows, { onConflict: 'account_id,buffer_post_id' });
      if (pErr) throw pErr;
    }

    if (videoSnapshotRows.length > 0) {
      // Best-effort daily snapshot persistence (gracefully ignored if migration 057 hasn't run yet)
      await db
        .from('buffer_video_metric_snapshots')
        .upsert(videoSnapshotRows, {
          onConflict: 'account_id,buffer_post_id,captured_day',
        })
        .then(() => undefined, () => undefined);
    }

    const orgList = Array.isArray(integration.organizations_json)
      ? (integration.organizations_json as Array<{ id: string; name: string }>)
      : [];
    const orgName =
      orgList.find((o) => o.id === orgId)?.name ??
      (integration.organization_name as string | null) ??
      null;

    await db
      .from('buffer_integrations')
      .update({
        organization_id: orgId,
        organization_name: orgName,
        status: 'connected',
        insights_available: postsRes.insightsAvailable,
        last_synced_at: nowIso,
        last_error: null,
        updated_at: nowIso,
      })
      .eq('account_id', accountId);

    invalidateBufferCaches(accountId);

    return {
      channelsSynced: channelRows.length,
      postsSynced: postRows.length,
      videosSynced,
      insightsAvailable: postsRes.insightsAvailable,
      organizationId: orgId,
      organizationName: orgName,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isAuthError = err instanceof BufferApiError && err.code === 'unauthorized';
    const nowIso = new Date().toISOString();
    await db
      .from('buffer_integrations')
      .update({
        status: isAuthError ? 'error' : 'connected',
        last_synced_at: nowIso,
        last_error: msg.slice(0, 500),
        updated_at: nowIso,
      })
      .eq('account_id', accountId);
    throw err;
  }
}

/**
 * Refreshes live performance metrics for a single tracked video post
 * via Buffer's `post(input: { id })` query and updates today's daily snapshot.
 */
export async function refreshSingleVideoPostMetrics(
  db: SupabaseClient,
  accountId: string,
  bufferPostId: string,
  opts: { fetchImpl?: BufferClientOptions['fetchImpl'] } = {}
): Promise<{ updated: boolean; views: number; engagements: number }> {
  const { data: integration } = await db
    .from('buffer_integrations')
    .select('api_key_encrypted')
    .eq('account_id', accountId)
    .maybeSingle();

  if (!integration?.api_key_encrypted) {
    throw new Error('Buffer integration is not connected.');
  }

  const apiKey = decrypt(integration.api_key_encrypted as string);
  const client = createBufferClient({ apiKey, fetchImpl: opts.fetchImpl });
  const post = await client.getPostById(bufferPostId);
  if (!post) {
    return { updated: false, views: 0, engagements: 0 };
  }

  const norm = extractNormalizedPostMetrics(post.metrics);
  const nowIso = new Date().toISOString();
  const todayUtc = nowIso.slice(0, 10);
  const videoAsset = post.assets?.find((a) => a.kind === 'video') ?? null;

  const { data: existingRow } = await db
    .from('buffer_posts')
    .select('service')
    .eq('account_id', accountId)
    .eq('buffer_post_id', bufferPostId)
    .maybeSingle();

  const service = (existingRow?.service as string) ?? 'social';
  const resolvedViews = norm.videoViews || norm.impressions;

  await db
    .from('buffer_posts')
    .update({
      status: post.status,
      text_content: post.text.slice(0, 4000),
      due_at: post.dueAt,
      sent_at: post.sentAt,
      impressions: norm.impressions,
      reach: norm.reach,
      reactions: norm.reactions,
      comments: norm.comments,
      shares: norm.shares,
      saves: norm.saves,
      clicks: norm.clicks,
      total_engagements: norm.totalEngagements,
      video_views: resolvedViews,
      watch_time_seconds: norm.watchTimeSeconds,
      completion_rate: norm.completionRate,
      ...(videoAsset?.source ? { video_url: videoAsset.source } : {}),
      ...(videoAsset?.thumbnail ? { thumbnail_url: videoAsset.thumbnail } : {}),
      metrics_updated_at: post.metricsUpdatedAt ?? nowIso,
      metrics_raw: post.metrics,
      synced_at: nowIso,
    })
    .eq('account_id', accountId)
    .eq('buffer_post_id', bufferPostId);

  if (post.status !== 'scheduled' && post.status !== 'buffer') {
    await db
      .from('buffer_video_metric_snapshots')
      .upsert(
        {
          account_id: accountId,
          buffer_post_id: bufferPostId,
          buffer_channel_id: post.channelId,
          service,
          video_views: resolvedViews,
          impressions: norm.impressions,
          reach: norm.reach,
          reactions: norm.reactions,
          comments: norm.comments,
          shares: norm.shares,
          saves: norm.saves,
          clicks: norm.clicks,
          total_engagements: norm.totalEngagements,
          completion_rate: norm.completionRate,
          captured_at: nowIso,
          captured_day: todayUtc,
        },
        { onConflict: 'account_id,buffer_post_id,captured_day' }
      )
      .then(() => undefined, () => undefined);
  }

  invalidateBufferCaches(accountId);
  return { updated: true, views: resolvedViews, engagements: norm.totalEngagements };
}

/**
 * Background cron helper: refreshes stale connected Buffer accounts (>30 min old).
 */
export async function syncStaleBufferIntegrations(
  db: SupabaseClient,
  maxAccounts = 10
): Promise<{ synced: number; failed: number }> {
  const cutoff = new Date(Date.now() - 30 * 60_000).toISOString();
  const { data: rows } = await db
    .from('buffer_integrations')
    .select('account_id')
    .eq('status', 'connected')
    .or(`last_synced_at.is.null,last_synced_at.lt.${cutoff}`)
    .limit(maxAccounts);

  let synced = 0;
  let failed = 0;
  for (const row of (rows ?? []) as Array<{ account_id: string }>) {
    try {
      await syncBufferForAccount(db, row.account_id);
      synced += 1;
    } catch {
      failed += 1;
    }
  }
  return { synced, failed };
}
