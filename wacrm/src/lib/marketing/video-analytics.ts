// ============================================================
// Video Studio Performance Analytics & Library Loader
//
// Aggregates Buffer-published & scheduled video posts, time-series
// daily performance snapshots, per-platform comparisons (TikTok,
// Instagram Reels, YouTube Shorts, Facebook Reels, LinkedIn, X),
// and WhatsApp Growth-Link revenue attribution.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BufferChannelRow,
  BufferIntegrationPublic,
  BufferOrganizationSummary,
  BufferPostRow,
  BufferVideoAssetRow,
  DigitalPresenceAudit,
  GrowthLink,
  VideoMetricSnapshotRow,
  VideoPerformanceReport,
  VideoPlatformBreakdown,
  VideoTrendPoint,
} from '@/types/marketing';
import { serverCache } from '@/lib/server/cache';

const VIDEO_NATIVE_SERVICES = new Set(['tiktok', 'youtube']);

/**
 * Determines whether a synced Buffer post is a video post eligible for
 * Video Studio tracking.
 */
export function isTrackedVideoPost(post: BufferPostRow): boolean {
  if (post.media_type === 'video') return true;
  if (post.video_asset_id || post.video_url) return true;
  if (post.post_format && ['reel', 'short', 'regularVideo'].includes(post.post_format)) {
    return true;
  }
  if (VIDEO_NATIVE_SERVICES.has((post.service || '').toLowerCase())) return true;
  return false;
}

export function effectiveVideoViews(post: BufferPostRow): number {
  const views = Number(post.video_views ?? 0);
  const impressions = Number(post.impressions ?? 0);
  return Math.max(views, impressions);
}

export interface VideoAnalyticsInput {
  integration: BufferIntegrationPublic | null;
  channels: BufferChannelRow[];
  posts: BufferPostRow[];
  snapshots: VideoMetricSnapshotRow[];
  assets: BufferVideoAssetRow[];
  growthLinks: Pick<
    GrowthLink,
    'slug' | 'clicks_count' | 'conversions_count' | 'attributed_revenue'
  >[];
}

/**
 * Pure deterministic calculation of the Video Studio performance report.
 */
export function computeVideoPerformanceReport(
  input: VideoAnalyticsInput
): VideoPerformanceReport {
  const { integration, channels, posts, snapshots, assets, growthLinks } = input;

  const videoPosts = posts.filter(isTrackedVideoPost);
  const scheduledQueue = videoPosts
    .filter((p) => p.status === 'scheduled' || p.status === 'buffer')
    .sort((a, b) => (a.due_at || '9999').localeCompare(b.due_at || '9999'));

  const publishedVideos = videoPosts
    .filter((p) => p.status !== 'scheduled' && p.status !== 'buffer')
    .sort((a, b) => (b.sent_at || b.due_at || '').localeCompare(a.sent_at || a.due_at || ''));

  const linkBySlug = new Map(
    growthLinks.map((l) => [l.slug.toLowerCase(), l])
  );

  // Totals across published videos
  let totalViews = 0;
  let totalImpressions = 0;
  let totalReach = 0;
  let totalEngagements = 0;
  let totalReactions = 0;
  let totalComments = 0;
  let totalShares = 0;
  let totalSaves = 0;
  let totalClicks = 0;
  let totalWatchTimeSeconds = 0;
  let completionSum = 0;
  let completionCount = 0;

  const attributedSlugs = new Set<string>();

  // Platform rollup accumulator
  const byPlatform = new Map<
    string,
    {
      service: string;
      videoCount: number;
      scheduledCount: number;
      totalViews: number;
      totalImpressions: number;
      totalEngagements: number;
      totalSaves: number;
      completionSum: number;
      completionCount: number;
    }
  >();

  const ensurePlat = (svc: string) => {
    const key = (svc || 'social').toLowerCase();
    let entry = byPlatform.get(key);
    if (!entry) {
      entry = {
        service: key,
        videoCount: 0,
        scheduledCount: 0,
        totalViews: 0,
        totalImpressions: 0,
        totalEngagements: 0,
        totalSaves: 0,
        completionSum: 0,
        completionCount: 0,
      };
      byPlatform.set(key, entry);
    }
    return entry;
  };

  for (const p of scheduledQueue) {
    ensurePlat(p.service).scheduledCount += 1;
  }

  for (const p of publishedVideos) {
    const views = effectiveVideoViews(p);
    const impressions = Number(p.impressions ?? 0);
    const reach = Number(p.reach ?? 0);
    const reactions = Number(p.reactions ?? 0);
    const comments = Number(p.comments ?? 0);
    const shares = Number(p.shares ?? 0);
    const saves = Number(p.saves ?? 0);
    const clicks = Number(p.clicks ?? 0);
    const engagements = Number(p.total_engagements ?? 0);
    const watchTime = Number(p.watch_time_seconds ?? 0);
    const comp = Number(p.completion_rate ?? 0);

    totalViews += views;
    totalImpressions += impressions;
    totalReach += reach;
    totalReactions += reactions;
    totalComments += comments;
    totalShares += shares;
    totalSaves += saves;
    totalClicks += clicks;
    totalEngagements += engagements;
    totalWatchTimeSeconds += watchTime;
    if (comp > 0) {
      completionSum += comp;
      completionCount += 1;
    }

    if (p.linked_growth_slug) {
      attributedSlugs.add(p.linked_growth_slug.toLowerCase());
    }

    const plat = ensurePlat(p.service);
    plat.videoCount += 1;
    plat.totalViews += views;
    plat.totalImpressions += impressions;
    plat.totalEngagements += engagements;
    plat.totalSaves += saves;
    if (comp > 0) {
      plat.completionSum += comp;
      plat.completionCount += 1;
    }
  }

  let videoDrivenWaClicks = 0;
  let videoDrivenRevenue = 0;
  for (const slug of attributedSlugs) {
    const link = linkBySlug.get(slug);
    if (link) {
      videoDrivenWaClicks += Number(link.clicks_count ?? 0);
      videoDrivenRevenue += Number(link.attributed_revenue ?? 0);
    }
  }

  const avgViewsPerVideo =
    publishedVideos.length > 0 ? Math.round(totalViews / publishedVideos.length) : 0;
  const engDenom = Math.max(totalViews, totalImpressions, totalReach);
  const avgEngagementRate =
    engDenom > 0 ? Math.round((totalEngagements / engDenom) * 10000) / 100 : 0;
  const avgCompletionRate =
    completionCount > 0
      ? Math.round((completionSum / completionCount) * 100) / 100
      : 0;

  const platformBreakdown: VideoPlatformBreakdown[] = [...byPlatform.values()]
    .map((p) => {
      const denom = Math.max(p.totalViews, p.totalImpressions);
      return {
        service: p.service,
        videoCount: p.videoCount,
        scheduledCount: p.scheduledCount,
        totalViews: p.totalViews,
        avgViewsPerVideo:
          p.videoCount > 0 ? Math.round(p.totalViews / p.videoCount) : 0,
        totalImpressions: p.totalImpressions,
        totalEngagements: p.totalEngagements,
        totalSaves: p.totalSaves,
        engagementRate:
          denom > 0 ? Math.round((p.totalEngagements / denom) * 10000) / 100 : 0,
        avgCompletionRate:
          p.completionCount > 0
            ? Math.round((p.completionSum / p.completionCount) * 100) / 100
            : 0,
      };
    })
    .sort(
      (a, b) =>
        b.totalViews - a.totalViews ||
        b.totalEngagements - a.totalEngagements ||
        b.videoCount - a.videoCount
    );

  // Build daily performance trend series from snapshots (falling back to sent_at date rollup)
  const trendMap = new Map<string, VideoTrendPoint>();
  const ensureDay = (day: string) => {
    let pt = trendMap.get(day);
    if (!pt) {
      pt = { date: day, views: 0, impressions: 0, engagements: 0, publishedCount: 0 };
      trendMap.set(day, pt);
    }
    return pt;
  };

  if (snapshots.length > 0) {
    for (const s of snapshots) {
      const day = String(s.captured_day || s.captured_at || '').slice(0, 10);
      if (!day) continue;
      const pt = ensureDay(day);
      pt.views += Math.max(Number(s.video_views ?? 0), Number(s.impressions ?? 0));
      pt.impressions += Number(s.impressions ?? 0);
      pt.engagements += Number(s.total_engagements ?? 0);
    }
    for (const p of publishedVideos) {
      const day = (p.sent_at || p.due_at || '').slice(0, 10);
      if (day && trendMap.has(day)) {
        trendMap.get(day)!.publishedCount += 1;
      }
    }
  } else {
    for (const p of publishedVideos) {
      const day = (p.sent_at || p.due_at || '').slice(0, 10);
      if (!day) continue;
      const pt = ensureDay(day);
      pt.views += effectiveVideoViews(p);
      pt.impressions += Number(p.impressions ?? 0);
      pt.engagements += Number(p.total_engagements ?? 0);
      pt.publishedCount += 1;
    }
  }

  const trendSeries = [...trendMap.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-30);

  const topVideos = [...publishedVideos]
    .sort(
      (a, b) =>
        effectiveVideoViews(b) - effectiveVideoViews(a) ||
        b.total_engagements - a.total_engagements ||
        (b.sent_at || '').localeCompare(a.sent_at || '')
    )
    .slice(0, 10);

  return {
    connected: Boolean(integration && integration.status !== 'disconnected'),
    integration,
    channels,
    totals: {
      totalVideos: videoPosts.length,
      publishedVideos: publishedVideos.length,
      scheduledVideos: scheduledQueue.length,
      totalViews,
      avgViewsPerVideo,
      totalImpressions,
      totalReach,
      totalEngagements,
      totalReactions,
      totalComments,
      totalShares,
      totalSaves,
      totalClicks,
      avgEngagementRate,
      avgCompletionRate,
      totalWatchTimeSeconds,
      videoDrivenWaClicks,
      videoDrivenRevenue,
      nextScheduledAt: scheduledQueue[0]?.due_at ?? null,
    },
    platformBreakdown,
    trendSeries,
    topVideos,
    scheduledQueue,
    publishedVideos,
    assets,
  };
}

/**
 * Loads the complete cached Video Studio report in one parallel DB pass.
 */
export async function loadVideoStudioReport(
  db: SupabaseClient,
  accountId: string
): Promise<VideoPerformanceReport> {
  return serverCache.getOrLoad(
    `marketing:videos:${accountId}`,
    15_000,
    async () => {
      const [intRes, chRes, postRes, snapRes, assetsRes, linksRes] =
        await Promise.all([
          db
            .from('buffer_integrations')
            .select(
              'id, account_id, buffer_account_id, buffer_account_email, buffer_account_name, organization_id, organization_name, organizations_json, status, insights_available, last_synced_at, last_error, ai_audit_summary, ai_audit_at'
            )
            .eq('account_id', accountId)
            .maybeSingle(),
          db
            .from('buffer_channels')
            .select('*')
            .eq('account_id', accountId)
            .order('service', { ascending: true }),
          db
            .from('buffer_posts')
            .select('*')
            .eq('account_id', accountId)
            .order('sent_at', { ascending: false, nullsFirst: false })
            .limit(120),
          db
            .from('buffer_video_metric_snapshots')
            .select('*')
            .eq('account_id', accountId)
            .order('captured_day', { ascending: false })
            .limit(300)
            .then((r) => (r.error ? { data: [] } : r)),
          db
            .from('buffer_video_assets')
            .select('*')
            .eq('account_id', accountId)
            .order('created_at', { ascending: false })
            .limit(40)
            .then((r) => (r.error ? { data: [] } : r)),
          db
            .from('growth_links')
            .select('slug, clicks_count, conversions_count, attributed_revenue')
            .eq('account_id', accountId),
        ]);

      const rawInt = intRes.data as Record<string, unknown> | null;
      const integration: BufferIntegrationPublic | null = rawInt
        ? {
            id: String(rawInt.id),
            account_id: String(rawInt.account_id),
            buffer_account_id: (rawInt.buffer_account_id as string | null) ?? null,
            buffer_account_email: (rawInt.buffer_account_email as string | null) ?? null,
            buffer_account_name: (rawInt.buffer_account_name as string | null) ?? null,
            organization_id: String(rawInt.organization_id),
            organization_name: (rawInt.organization_name as string | null) ?? null,
            organizations: Array.isArray(rawInt.organizations_json)
              ? (rawInt.organizations_json as BufferOrganizationSummary[])
              : [],
            status: rawInt.status as BufferIntegrationPublic['status'],
            insights_available: Boolean(rawInt.insights_available),
            last_synced_at: (rawInt.last_synced_at as string | null) ?? null,
            last_error: (rawInt.last_error as string | null) ?? null,
            ai_audit_summary:
              (rawInt.ai_audit_summary as DigitalPresenceAudit | null) ?? null,
            ai_audit_at: (rawInt.ai_audit_at as string | null) ?? null,
          }
        : null;

      return computeVideoPerformanceReport({
        integration,
        channels: (chRes.data ?? []) as BufferChannelRow[],
        posts: (postRes.data ?? []) as BufferPostRow[],
        snapshots: (snapRes.data ?? []) as VideoMetricSnapshotRow[],
        assets: (assetsRes.data ?? []) as BufferVideoAssetRow[],
        growthLinks: (linksRes.data ?? []) as GrowthLink[],
      });
    },
    { staleWhileRevalidateMs: 30_000 }
  );
}
