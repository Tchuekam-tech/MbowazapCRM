import { describe, it, expect, vi } from 'vitest';
import {
  BufferApiError,
  createBufferClient,
  extractNormalizedPostMetrics,
} from './buffer-client';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('Buffer GraphQL & Tus Media Client', () => {
  it('createPost for Facebook Reel sends valid FacebookPostMetadataInput (no title, no reel firstComment, no thumbnailOffset, no Error fragment)', async () => {
    const queries: string[] = [];
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      queries.push(body.query);
      return jsonResponse({
        data: {
          createPost: {
            __typename: 'PostActionSuccess',
            post: { id: 'p-fb-1', text: 'Reel text', dueAt: null, status: 'sent' },
          },
        },
      });
    });

    const client = createBufferClient({ apiKey: 'test-key', fetchImpl: fetchImpl as unknown as typeof fetch });
    const res = await client.createPost({
      channelId: 'ch-fb',
      text: 'Reel text',
      mode: 'shareNow',
      service: 'facebook',
      videoAsset: { id: 'asset-123', thumbnailOffsetMs: 2500 },
      metadata: { facebook: { type: 'reel', firstComment: 'should be ignored on reel' } },
    });

    expect(res.id).toBe('p-fb-1');
    const q = queries[0]!;
    expect(q).toContain('metadata: { facebook: { type: reel } }');
    expect(q).not.toContain('title:');
    expect(q).not.toContain('firstComment:');
    expect(q).not.toContain('thumbnailOffset');
    expect(q).not.toContain('... on Error');
    expect(q).toContain('... on MutationError');
  });

  it('createPost for TikTok omits invalid type field and keeps thumbnailOffset', async () => {
    const queries: string[] = [];
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      queries.push(JSON.parse(String(init?.body ?? '{}')).query);
      return jsonResponse({
        data: {
          createPost: {
            __typename: 'PostActionSuccess',
            post: { id: 'p-tt-1', text: 'TikTok caption', dueAt: null, status: 'scheduled' },
          },
        },
      });
    });

    const client = createBufferClient({ apiKey: 'test-key', fetchImpl: fetchImpl as unknown as typeof fetch });
    await client.createPost({
      channelId: 'ch-tt',
      text: 'TikTok caption',
      mode: 'addToQueue',
      service: 'tiktok',
      videoAsset: { id: 'asset-456', thumbnailOffsetMs: 1500 },
      metadata: { tiktok: { isAiGenerated: true, isBrandedContent: false } },
    });

    const q = queries[0]!;
    expect(q).toContain('thumbnailOffset: 1500');
    expect(q).toContain('metadata: { tiktok: { isAiGenerated: true, isBrandedContent: false } }');
    expect(q).not.toContain('type: post');
    expect(q).not.toContain('... on Error');
  });

  it('createPost for Instagram Reel always includes required shouldShareToFeed and type', async () => {
    const queries: string[] = [];
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      queries.push(JSON.parse(String(init?.body ?? '{}')).query);
      return jsonResponse({
        data: {
          createPost: {
            __typename: 'PostActionSuccess',
            post: { id: 'p-ig-1', text: 'IG Reel', dueAt: null, status: 'scheduled' },
          },
        },
      });
    });

    const client = createBufferClient({ apiKey: 'test-key', fetchImpl: fetchImpl as unknown as typeof fetch });
    await client.createPost({
      channelId: 'ch-ig',
      text: 'IG Reel',
      mode: 'addToQueue',
      service: 'instagram',
      videoAsset: { id: 'asset-789', thumbnailOffsetMs: 1000 },
    });

    const q = queries[0]!;
    expect(q).toContain('metadata: { instagram: { type: reel, shouldShareToFeed: true } }');
    expect(q).toContain('thumbnailOffset: 1000');
  });

  it('createPost for YouTube strips forbidden < and > characters and omits thumbnailOffset', async () => {
    const queries: string[] = [];
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      queries.push(JSON.parse(String(init?.body ?? '{}')).query);
      return jsonResponse({
        data: {
          createPost: {
            __typename: 'PostActionSuccess',
            post: { id: 'p-yt-1', text: 'Watch now -> link', dueAt: null, status: 'scheduled' },
          },
        },
      });
    });

    const client = createBufferClient({ apiKey: 'test-key', fetchImpl: fetchImpl as unknown as typeof fetch });
    await client.createPost({
      channelId: 'ch-yt',
      text: 'Watch now -> <link>',
      mode: 'addToQueue',
      service: 'youtube',
      videoAsset: { id: 'asset-yt', thumbnailOffsetMs: 2000 },
      metadata: {
        youtube: { title: 'My <Best> Video!', type: 'short', categoryId: '22', privacy: 'public' },
      },
    });

    const q = queries[0]!;
    expect(q).toContain('title: "My Best Video!"');
    expect(q).toContain('text: "Watch now - link"');
    expect(q).not.toContain('thumbnailOffset');
  });

  it('createPost automatically retries with notification scheduling when Buffer requires it', async () => {
    const queries: string[] = [];
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const q = JSON.parse(String(init?.body ?? '{}')).query;
      queries.push(q);
      if (queries.length === 1) {
        return jsonResponse({
          data: {
            createPost: {
              __typename: 'InvalidInputError',
              message: 'Instagram personal profile channels require notification scheduling. Use notification scheduling instead.',
            },
          },
        });
      }
      return jsonResponse({
        data: {
          createPost: {
            __typename: 'PostActionSuccess',
            post: { id: 'p-ig-notif', text: 'Reminder', dueAt: null, status: 'scheduled' },
          },
        },
      });
    });

    const client = createBufferClient({ apiKey: 'test-key', fetchImpl: fetchImpl as unknown as typeof fetch });
    const res = await client.createPost({
      channelId: 'ch-ig',
      text: 'Reminder',
      service: 'instagram',
      videoAsset: { id: 'asset-1' },
    });

    expect(queries).toHaveLength(2);
    expect(queries[0]).toContain('schedulingType: automatic');
    expect(queries[1]).toContain('schedulingType: notification');
    expect(res.schedulingType).toBe('notification');
  });

  it('getAssetStatus queries AssetsConnection edges.node properly', async () => {
    const queries: string[] = [];
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      queries.push(JSON.parse(String(init?.body ?? '{}')).query);
      return jsonResponse({
        data: {
          assets: {
            edges: [{ node: { id: 'asset-99', status: 'ready' } }],
          },
        },
      });
    });

    const client = createBufferClient({ apiKey: 'test-key', fetchImpl: fetchImpl as unknown as typeof fetch });
    const status = await client.getAssetStatus('org-1', 'asset-99');
    expect(status).toBe('ready');
    expect(queries[0]).toContain('edges');
    expect(queries[0]).toContain('node');
  });

  it('uploadVideoFile returns enriched metadata from 201 JSON and surfaces 403 requiredScopes cleanly', async () => {
    const fetchOk = vi.fn(async () =>
      jsonResponse(
        {
          id: 'buf-vid-1',
          status: 'ready',
          source: 'https://buffer-media-uploads.s3.amazonaws.com/org/buf-vid-1',
          thumbnail: 'https://buffer-media-uploads.s3.amazonaws.com/org/buf-vid-1-thumb',
          size: 13300000,
          mimeType: 'video/mp4',
          video: { durationMs: 30400 },
        },
        201
      )
    );

    const clientOk = createBufferClient({ apiKey: 'test-key', fetchImpl: fetchOk as unknown as typeof fetch });
    const uploaded = await clientOk.uploadVideoFile({
      bytes: new Uint8Array([1, 2, 3, 4]),
      filename: 'clip.mp4',
      organizationId: 'org-1',
      mimeType: 'video/mp4',
    });

    expect(uploaded).toMatchObject({
      id: 'buf-vid-1',
      status: 'ready',
      durationSeconds: 30,
      source: 'https://buffer-media-uploads.s3.amazonaws.com/org/buf-vid-1',
      thumbnail: 'https://buffer-media-uploads.s3.amazonaws.com/org/buf-vid-1-thumb',
    });

    const fetch403 = vi.fn(async () =>
      jsonResponse(
        {
          error: 'insufficient_scope',
          requiredScopes: ['assets:write'],
          grantedScopes: ['posts:write'],
        },
        403
      )
    );
    const client403 = createBufferClient({ apiKey: 'test-key', fetchImpl: fetch403 as unknown as typeof fetch });
    await expect(
      client403.uploadVideoFile({
        bytes: new Uint8Array([1, 2, 3]),
        filename: 'clip.mp4',
        organizationId: 'org-1',
      })
    ).rejects.toThrow(/Required scopes: assets:write/);
  });

  it('uploadVideoFile does not send duplicate PATCH when Tus 201 Upload-Offset already matches Upload-Length', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(null, {
        status: 201,
        headers: {
          Location: 'https://uploads.buffer.com/uploads/tus-id-77',
          'Upload-Offset': '4',
        },
      })
    );
    const client = createBufferClient({ apiKey: 'test-key', fetchImpl: fetchMock as unknown as typeof fetch });
    const res = await client.uploadVideoFile({
      bytes: new Uint8Array([1, 2, 3, 4]),
      filename: 'clip.mp4',
      organizationId: 'org-1',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.id).toBe('tus-id-77');
  });

  it('editPost and deletePost omit invalid Error inline fragment', async () => {
    const queries: string[] = [];
    const fetchMock = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      const q = JSON.parse(String(init?.body ?? '{}')).query;
      queries.push(q);
      if (q.includes('editPost')) {
        return jsonResponse({
          data: { editPost: { __typename: 'PostActionSuccess', post: { id: 'p1', text: 'Updated', dueAt: null } } },
        });
      }
      return jsonResponse({
        data: { deletePost: { __typename: 'DeletePostSuccess', id: 'p1' } },
      });
    });

    const client = createBufferClient({ apiKey: 'k', fetchImpl: fetchMock as unknown as typeof fetch });
    await client.editPost({ postId: 'p1', text: 'Updated' });
    await client.deletePost('p1');
    expect(queries[0]).not.toContain('... on Error');
    expect(queries[1]).not.toContain('... on Error');
  });

  it('extractNormalizedPostMetrics converts totalTimeWatched minutes to seconds and avoids double-counting Facebook likes', () => {
    const m = extractNormalizedPostMetrics([
      { type: 'views', name: 'Views', value: 1200, unit: 'count' },
      { type: 'totalTimeWatched', name: 'Total Time Watched', value: 15, unit: 'count' },
      { type: 'reactions', name: 'Reactions', value: 80, unit: 'count' },
      { type: 'likes', name: 'Likes', value: 65, unit: 'count' },
      { type: 'comments', name: 'Comments', value: 12, unit: 'count' },
      { type: 'shares', name: 'Shares', value: 8, unit: 'count' },
    ]);
    expect(m.videoViews).toBe(1200);
    expect(m.watchTimeSeconds).toBe(900); // 15 min * 60s
    expect(m.reactions).toBe(80); // NOT 80 + 65
    expect(m.totalEngagements).toBe(100); // 80 + 12 + 8
  });

  it('wraps GraphQL MutationError cleanly into BufferApiError', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        data: { createPost: { __typename: 'LimitReachedError', message: 'Queue limit reached' } },
      })
    );
    const client = createBufferClient({ apiKey: 'k', fetchImpl: fetchMock as unknown as typeof fetch });
    await expect(
      client.createPost({ channelId: 'ch', text: 'hi' })
    ).rejects.toBeInstanceOf(BufferApiError);
  });
});
