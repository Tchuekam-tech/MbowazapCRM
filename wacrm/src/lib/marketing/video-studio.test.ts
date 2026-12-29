import { describe, it, expect, vi } from 'vitest';
import {
  BUFFER_GRAPHQL_ENDPOINT,
  BUFFER_UPLOADS_ENDPOINT,
  BufferApiError,
  createBufferClient,
  extractNormalizedPostMetrics,
} from './buffer-client';
import {
  computeVideoPerformanceReport,
  isTrackedVideoPost,
} from './video-analytics';
import type { BufferPostRow, BufferVideoAssetRow, VideoMetricSnapshotRow } from '@/types/marketing';

function jsonRes(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('Buffer Video API Client', () => {
  it('uploads a local video file via Tus 1.0.0 with base64 metadata headers', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonRes({ id: 'asset_vid_123', status: 'ready' }, 200),
    );
    const client = createBufferClient({ apiKey: 'buf_test_key', fetchImpl });

    const bytes = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]);
    const uploaded = await client.uploadVideoFile({
      bytes,
      filename: 'launch-reel.mp4',
      organizationId: 'org_99',
      mimeType: 'video/mp4',
    });

    expect(uploaded).toMatchObject({ id: 'asset_vid_123', status: 'ready' });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`${BUFFER_UPLOADS_ENDPOINT}/uploads`);
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer buf_test_key');
    expect(headers['Tus-Resumable']).toBe('1.0.0');
    expect(headers['Upload-Length']).toBe(String(bytes.byteLength));
    expect(headers['Upload-Metadata']).toContain(
      `filename ${Buffer.from('launch-reel.mp4').toString('base64')}`,
    );
    expect(headers['Upload-Metadata']).toContain(
      `organizationId ${Buffer.from('org_99').toString('base64')}`,
    );
  });

  it('handles 201 Created Tus Location + PATCH upload seamlessly', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response('', { status: 201, headers: { Location: '/uploads/tus_abc' } }),
      )
      .mockResolvedValueOnce(jsonRes({ id: 'asset_tus_abc', status: 'ready' }, 200));

    const client = createBufferClient({ apiKey: 'buf_test_key', fetchImpl });
    const res = await client.uploadVideoFile({
      bytes: new Uint8Array([1, 2, 3, 4]),
      filename: 'clip.mov',
      organizationId: 'org_1',
    });

    expect(res).toMatchObject({ id: 'asset_tus_abc', status: 'ready' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1]![0]).toBe(`${BUFFER_UPLOADS_ENDPOINT}/uploads/tus_abc`);
    expect(fetchImpl.mock.calls[1]![1]?.method).toBe('PATCH');
  });

  it('imports video from public HTTPS URL and reports 202 processing cleanly', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonRes({ id: 'asset_url_42', status: 'processing' }, 202))
      .mockResolvedValueOnce(
        jsonRes({
          data: { assets: { edges: [{ node: { id: 'asset_url_42', status: 'READY' } }] } },
        }, 200),
      );

    const client = createBufferClient({ apiKey: 'buf_test_key', fetchImpl });
    const uploaded = await client.uploadVideoFromUrl({
      url: 'https://cdn.example.com/demo.mp4',
      filename: 'demo.mp4',
      organizationId: 'org_1',
    });
    expect(uploaded).toMatchObject({ id: 'asset_url_42', status: 'processing' });

    const polled = await client.getAssetStatus('org_1', 'asset_url_42');
    expect(polled).toBe('ready');
  });

  it('creates customScheduled video posts with schedulingType: automatic, thumbnailOffset, and YouTube metadata', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonRes({
        data: {
          createPost: {
            __typename: 'PostActionSuccess',
            post: {
              id: 'post_yt_1',
              text: 'Watch our launch demo!',
              dueAt: '2026-12-30T15:00:00.000Z',
              status: 'scheduled',
            },
          },
        },
      }),
    );

    const client = createBufferClient({ apiKey: 'buf_test_key', fetchImpl });
    const created = await client.createPost({
      channelId: 'ch_yt',
      service: 'youtube',
      text: 'Watch our launch demo!',
      mode: 'customScheduled',
      dueAt: '2026-12-30T15:00:00.000Z',
      videoAsset: { id: 'asset_vid_123', thumbnailOffsetMs: 2500 },
      metadata: {
        youtube: {
          title: 'Launch Demo Short',
          type: 'short',
          categoryId: '28',
          privacy: 'public',
          madeForKids: false,
        },
      },
    });

    expect(created.id).toBe('post_yt_1');
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(BUFFER_GRAPHQL_ENDPOINT);
    const body = JSON.parse(String(init?.body)) as { query: string };
    expect(body.query).toContain('schedulingType: automatic');
    expect(body.query).toContain('mode: customScheduled');
    expect(body.query).toContain('dueAt: "2026-12-30T15:00:00.000Z"');
    // YouTube does not support thumbnailOffset (Instagram/TikTok/Pinterest only)
    expect(body.query).not.toContain('thumbnailOffset');
    expect(body.query).toContain('youtube: { title: "Launch Demo Short"');
    expect(body.query).toContain('type: short');
  });

  it('supports editPost (reschedule + caption update) and deletePost mutations', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonRes({
          data: {
            editPost: {
              __typename: 'PostActionSuccess',
              post: {
                id: 'post_1',
                text: 'Updated caption',
                dueAt: '2026-12-31T18:00:00.000Z',
              },
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonRes({
          data: {
            deletePost: {
              __typename: 'DeletePostSuccess',
              id: 'post_1',
            },
          },
        }),
      );

    const client = createBufferClient({ apiKey: 'buf_test_key', fetchImpl });
    const edited = await client.editPost({
      postId: 'post_1',
      text: 'Updated caption',
      dueAt: '2026-12-31T18:00:00.000Z',
    });
    expect(edited.dueAt).toBe('2026-12-31T18:00:00.000Z');

    const deleted = await client.deletePost('post_1');
    expect(deleted.id).toBe('post_1');
  });

  it('rejects empty upload files with typed upload_error', async () => {
    const client = createBufferClient({ apiKey: 'buf_test_key' });
    await expect(
      client.uploadVideoFile({
        bytes: new Uint8Array([]),
        filename: 'empty.mp4',
        organizationId: 'org_1',
      }),
    ).rejects.toBeInstanceOf(BufferApiError);
  });

  it('extracts video-specific metrics (views, watch time, completion rate, saves)', () => {
    const norm = extractNormalizedPostMetrics([
      { type: 'video_views', name: 'Video Views', value: 14500, unit: 'count' },
      { type: 'impressions', name: 'Impressions', value: 18200, unit: 'count' },
      { type: 'watch_time', name: 'Watch Time', value: 4200, unit: 'count' },
      { type: 'completion_rate', name: 'Completion Rate', value: 41.5, unit: 'percentage' },
      { type: 'reactions', name: 'Likes', value: 820, unit: 'count' },
      { type: 'comments', name: 'Comments', value: 65, unit: 'count' },
      { type: 'shares', name: 'Shares', value: 140, unit: 'count' },
      { type: 'saves', name: 'Saves', value: 95, unit: 'count' },
      { type: 'clicks', name: 'Link Clicks', value: 50, unit: 'count' },
    ]);

    expect(norm.videoViews).toBe(14500);
    expect(norm.impressions).toBe(18200);
    expect(norm.watchTimeSeconds).toBe(4200);
    expect(norm.completionRate).toBe(41.5);
    expect(norm.saves).toBe(95);
    expect(norm.totalEngagements).toBe(820 + 65 + 140 + 95 + 50);
  });
});

describe('Video Performance Analytics Engine', () => {
  it('identifies tracked videos, builds platform breakdown, trend series, and WA revenue attribution', () => {
    const posts: BufferPostRow[] = [
      {
        id: '1',
        account_id: 'acc_1',
        buffer_post_id: 'bp_tt_1',
        buffer_channel_id: 'ch_tt',
        service: 'tiktok',
        status: 'sent',
        text_content: 'Behind the scenes! Tap /go/video-launch',
        due_at: null,
        sent_at: '2026-12-20T14:00:00Z',
        impressions: 24000,
        reach: 21000,
        reactions: 1400,
        comments: 110,
        shares: 230,
        saves: 160,
        clicks: 90,
        total_engagements: 1990,
        linked_growth_slug: 'video-launch',
        media_type: 'video',
        video_views: 25200,
        watch_time_seconds: 12600,
        completion_rate: 48,
      },
      {
        id: '2',
        account_id: 'acc_1',
        buffer_post_id: 'bp_ig_sched',
        buffer_channel_id: 'ch_ig',
        service: 'instagram',
        status: 'scheduled',
        text_content: 'Upcoming Reel',
        due_at: '2026-12-29T16:00:00Z',
        sent_at: null,
        impressions: 0,
        reach: 0,
        reactions: 0,
        comments: 0,
        shares: 0,
        clicks: 0,
        total_engagements: 0,
        linked_growth_slug: null,
        media_type: 'video',
        post_format: 'reel',
      },
      {
        id: '3',
        account_id: 'acc_1',
        buffer_post_id: 'bp_text_only',
        buffer_channel_id: 'ch_li',
        service: 'linkedin',
        status: 'sent',
        text_content: 'Text-only LinkedIn update',
        due_at: null,
        sent_at: '2026-12-19T10:00:00Z',
        impressions: 900,
        reach: 800,
        reactions: 20,
        comments: 4,
        shares: 1,
        clicks: 5,
        total_engagements: 30,
        linked_growth_slug: null,
        media_type: 'text',
      },
    ];

    expect(isTrackedVideoPost(posts[0]!)).toBe(true);
    expect(isTrackedVideoPost(posts[1]!)).toBe(true);
    expect(isTrackedVideoPost(posts[2]!)).toBe(false);

    const snapshots: VideoMetricSnapshotRow[] = [
      {
        id: 's1',
        account_id: 'acc_1',
        buffer_post_id: 'bp_tt_1',
        buffer_channel_id: 'ch_tt',
        service: 'tiktok',
        video_views: 11000,
        impressions: 10500,
        reach: 9800,
        reactions: 600,
        comments: 45,
        shares: 90,
        saves: 70,
        clicks: 40,
        total_engagements: 845,
        completion_rate: 46,
        captured_at: '2026-12-21T10:00:00Z',
        captured_day: '2026-12-21',
      },
      {
        id: 's2',
        account_id: 'acc_1',
        buffer_post_id: 'bp_tt_1',
        buffer_channel_id: 'ch_tt',
        service: 'tiktok',
        video_views: 25200,
        impressions: 24000,
        reach: 21000,
        reactions: 1400,
        comments: 110,
        shares: 230,
        saves: 160,
        clicks: 90,
        total_engagements: 1990,
        completion_rate: 48,
        captured_at: '2026-12-22T10:00:00Z',
        captured_day: '2026-12-22',
      },
    ];

    const assets: BufferVideoAssetRow[] = [
      {
        id: 'asset_row_1',
        account_id: 'acc_1',
        user_id: 'u_1',
        title: 'Launch Clip',
        filename: 'launch.mp4',
        mime_type: 'video/mp4',
        file_size_bytes: 5_200_000,
        duration_seconds: 34,
        source_url: null,
        thumbnail_url: null,
        thumbnail_offset_ms: 2000,
        buffer_asset_id: 'buf_asset_1',
        buffer_status: 'ready',
        last_error: null,
        created_at: '2026-12-20T12:00:00Z',
        updated_at: '2026-12-20T12:00:00Z',
      },
    ];

    const report = computeVideoPerformanceReport({
      integration: {
        id: 'int_1',
        account_id: 'acc_1',
        buffer_account_id: 'ba_1',
        buffer_account_email: 'creator@brand.com',
        buffer_account_name: 'Creator',
        organization_id: 'org_1',
        organization_name: 'Brand Studio',
        organizations: [{ id: 'org_1', name: 'Brand Studio' }],
        status: 'connected',
        insights_available: true,
        last_synced_at: '2026-12-22T10:00:00Z',
        last_error: null,
        ai_audit_summary: null,
        ai_audit_at: null,
      },
      channels: [],
      posts,
      snapshots,
      assets,
      growthLinks: [
        {
          slug: 'video-launch',
          clicks_count: 145,
          conversions_count: 31,
          attributed_revenue: 4850,
        },
      ],
    });

    expect(report.connected).toBe(true);
    expect(report.totals.totalVideos).toBe(2);
    expect(report.totals.publishedVideos).toBe(1);
    expect(report.totals.scheduledVideos).toBe(1);
    expect(report.totals.totalViews).toBe(25200);
    expect(report.totals.totalSaves).toBe(160);
    expect(report.totals.videoDrivenWaClicks).toBe(145);
    expect(report.totals.videoDrivenRevenue).toBe(4850);
    expect(report.totals.nextScheduledAt).toBe('2026-12-29T16:00:00Z');
    expect(report.platformBreakdown).toHaveLength(2);
    expect(report.trendSeries).toHaveLength(2);
    expect(report.trendSeries[1]!.views).toBe(25200);
    expect(report.assets).toHaveLength(1);
  });
});
