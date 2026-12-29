// ============================================================
// Buffer Public GraphQL API Client (https://api.buffer.com)
// + Buffer Media Upload Service (https://uploads.buffer.com)
//
// Authenticates with the user's personal Buffer API key
// (Settings -> API in Buffer) via `Authorization: Bearer <key>`.
//
// Key production guarantees:
//   - Strict request timeout via AbortSignal.timeout
//   - Graceful insights & asset degradation: if a key lacks
//     `insightsRead` or plan-level fields, automatically retries
//     without them so channels & posts still sync 100%
//   - Safe GraphQL string escaping (never vulnerable to injection
//     or custom-scalar mismatches)
//   - Direct video uploads (Tus 1.0.0) & public URL ingestion
//     returning Buffer asset IDs for video publishing & scheduling
// ============================================================

import type { BufferOrganizationSummary } from '@/types/marketing';

export const BUFFER_GRAPHQL_ENDPOINT = 'https://api.buffer.com';
export const BUFFER_UPLOADS_ENDPOINT = 'https://uploads.buffer.com';
const DEFAULT_TIMEOUT_MS = 12_000;
const UPLOAD_TIMEOUT_MS = 45_000;

export type BufferErrorCode =
  | 'unauthorized'
  | 'rate_limited'
  | 'graphql_error'
  | 'upload_error'
  | 'network_error'
  | 'timeout'
  | 'invalid_response';

export class BufferApiError extends Error {
  readonly code: BufferErrorCode;
  readonly httpStatus: number | null;
  constructor(
    code: BufferErrorCode,
    message: string,
    httpStatus: number | null = null
  ) {
    super(message);
    this.name = 'BufferApiError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface BufferAccountInfo {
  id: string;
  email: string | null;
  name: string | null;
  organizations: BufferOrganizationSummary[];
}

export interface BufferChannelPayload {
  id: string;
  name: string;
  displayName: string | null;
  service: string;
  avatar: string | null;
  isQueuePaused: boolean;
}

export interface BufferPostMetricItem {
  type: string;
  name: string | null;
  value: number;
  unit: string | null;
}

export interface BufferPostAssetItem {
  kind: 'video' | 'image' | 'document' | 'unknown';
  id: string | null;
  source: string | null;
  mimeType: string | null;
  thumbnail: string | null;
}

export interface BufferPostPayload {
  id: string;
  text: string;
  status: string;
  dueAt: string | null;
  sentAt: string | null;
  channelId: string;
  metricsUpdatedAt?: string | null;
  mediaType?: 'text' | 'image' | 'video' | 'carousel' | 'document';
  assets?: BufferPostAssetItem[];
  metrics: BufferPostMetricItem[];
}

export interface BufferPostsResult {
  posts: BufferPostPayload[];
  insightsAvailable: boolean;
}

export interface BufferUploadedAsset {
  id: string;
  status: 'ready' | 'processing' | 'failed';
}

export interface VideoPublishMetadata {
  youtube?: {
    title: string;
    type?: 'short' | 'regularVideo';
    categoryId?: string;
    privacy?: 'public' | 'unlisted' | 'private';
    madeForKids?: boolean;
    notifySubscribers?: boolean;
    embeddable?: boolean;
  };
  tiktok?: {
    title?: string;
    type?: 'post';
    isAiGenerated?: boolean;
    isBrandedContent?: boolean;
  };
  instagram?: {
    type?: 'reel' | 'story' | 'post';
    firstComment?: string;
  };
  facebook?: {
    type?: 'reel' | 'post';
    title?: string;
    firstComment?: string;
  };
  linkedin?: {
    firstComment?: string;
  };
}

export interface BufferClientOptions {
  apiKey: string;
  endpoint?: string;
  uploadsEndpoint?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Safely quotes a string as a GraphQL string literal. */
function gqlString(value: string): string {
  return JSON.stringify(String(value));
}

function encodeBase64Utf8(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64');
}

function normalizeServiceName(service: string | null | undefined): string {
  const s = (service || 'social').trim().toLowerCase();
  if (s === 'x') return 'twitter';
  return s || 'social';
}

function inferAssetKind(
  typename: string | null | undefined,
  mimeType: string | null | undefined,
  source: string | null | undefined
): BufferPostAssetItem['kind'] {
  const tn = (typename || '').toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  const src = (source || '').toLowerCase();
  if (
    tn.includes('video') ||
    mime.startsWith('video/') ||
    /\.(mp4|mov|m4v|webm)(\?|$)/i.test(src)
  ) {
    return 'video';
  }
  if (
    tn.includes('image') ||
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif)(\?|$)/i.test(src)
  ) {
    return 'image';
  }
  if (tn.includes('document') || mime === 'application/pdf') {
    return 'document';
  }
  return 'unknown';
}

function deriveMediaType(
  assets: BufferPostAssetItem[]
): 'text' | 'image' | 'video' | 'carousel' | 'document' {
  if (assets.length === 0) return 'text';
  if (assets.some((a) => a.kind === 'video')) return 'video';
  if (assets.some((a) => a.kind === 'document')) return 'document';
  if (assets.length > 1) return 'carousel';
  if (assets.some((a) => a.kind === 'image')) return 'image';
  return 'text';
}

export function extractNormalizedPostMetrics(metrics: BufferPostMetricItem[]): {
  impressions: number;
  reach: number;
  videoViews: number;
  watchTimeSeconds: number;
  completionRate: number;
  reactions: number;
  comments: number;
  shares: number;
  saves: number;
  clicks: number;
  totalEngagements: number;
} {
  let impressions = 0;
  let reach = 0;
  let videoViews = 0;
  let watchTimeSeconds = 0;
  let completionRate = 0;
  let reactions = 0;
  let comments = 0;
  let shares = 0;
  let saves = 0;
  let clicks = 0;

  for (const m of metrics) {
    const val = Number(m.value ?? 0);
    if (!Number.isFinite(val) || val < 0) continue;
    const key = `${m.type || ''} ${m.name || ''}`.toLowerCase();
    const unit = (m.unit || '').toLowerCase();

    if (
      key.includes('completion') ||
      (key.includes('retention') && unit === 'percentage')
    ) {
      completionRate = Math.min(100, Math.max(completionRate, Math.round(val * 100) / 100));
    } else if (
      key.includes('watch_time') ||
      key.includes('watch time') ||
      key.includes('watchtime') ||
      key.includes('play_time') ||
      key.includes('play time')
    ) {
      // Buffer may return milliseconds or seconds depending on network
      const seconds = key.includes('ms') || val > 86_400_000 ? Math.round(val / 1000) : Math.round(val);
      watchTimeSeconds = Math.max(watchTimeSeconds, seconds);
    } else if (
      key.includes('video_view') ||
      key.includes('video view') ||
      key.includes('videoview') ||
      key.includes('play') ||
      key.includes('3s_view')
    ) {
      videoViews = Math.max(videoViews, Math.round(val));
      impressions = Math.max(impressions, Math.round(val));
    } else if (key.includes('impression')) {
      impressions = Math.max(impressions, Math.round(val));
    } else if (key.includes('view')) {
      videoViews = Math.max(videoViews, Math.round(val));
      impressions = Math.max(impressions, Math.round(val));
    } else if (key.includes('reach')) {
      reach = Math.max(reach, Math.round(val));
    } else if (
      key.includes('reaction') ||
      key.includes('like') ||
      key.includes('favorite') ||
      key.includes('upvote')
    ) {
      reactions += Math.round(val);
    } else if (key.includes('comment') || key.includes('repl')) {
      comments += Math.round(val);
    } else if (key.includes('save') || key.includes('bookmark')) {
      saves += Math.round(val);
    } else if (
      key.includes('share') ||
      key.includes('repost') ||
      key.includes('retweet')
    ) {
      shares += Math.round(val);
    } else if (key.includes('click') || key.includes('link')) {
      clicks += Math.round(val);
    }
  }

  const totalEngagements = reactions + comments + shares + saves + clicks;
  return {
    impressions,
    reach: reach || impressions,
    videoViews,
    watchTimeSeconds,
    completionRate,
    reactions,
    comments,
    shares,
    saves,
    clicks,
    totalEngagements,
  };
}

/**
 * Serializes channel-specific Buffer `metadata: { ... }` GraphQL input for
 * video posts so YouTube Shorts/Videos, TikTok, Instagram Reels, Facebook
 * Reels, and LinkedIn posts validate cleanly on first submit.
 */
function buildMetadataGraphqlInput(
  service: string | undefined,
  metadata: VideoPublishMetadata | undefined
): string {
  if (!metadata) return '';
  const svc = normalizeServiceName(service);

  if (svc === 'youtube' && metadata.youtube) {
    const yt = metadata.youtube;
    const fields: string[] = [
      `title: ${gqlString(yt.title.trim() || 'Video Update')}`,
      `type: ${yt.type === 'regularVideo' ? 'regularVideo' : 'short'}`,
      `categoryId: ${gqlString(yt.categoryId?.trim() || '22')}`,
      `privacy: ${yt.privacy === 'unlisted' || yt.privacy === 'private' ? yt.privacy : 'public'}`,
      `madeForKids: ${Boolean(yt.madeForKids)}`,
    ];
    if (typeof yt.notifySubscribers === 'boolean') {
      fields.push(`notifySubscribers: ${yt.notifySubscribers}`);
    }
    if (typeof yt.embeddable === 'boolean') {
      fields.push(`embeddable: ${yt.embeddable}`);
    }
    return `, metadata: { youtube: { ${fields.join(', ')} } }`;
  }

  if (svc === 'tiktok' && metadata.tiktok) {
    const tt = metadata.tiktok;
    const fields: string[] = [`type: post`];
    if (tt.title?.trim()) fields.push(`title: ${gqlString(tt.title.trim())}`);
    if (typeof tt.isAiGenerated === 'boolean') {
      fields.push(`isAiGenerated: ${tt.isAiGenerated}`);
    }
    if (typeof tt.isBrandedContent === 'boolean') {
      fields.push(`isBrandedContent: ${tt.isBrandedContent}`);
    }
    return `, metadata: { tiktok: { ${fields.join(', ')} } }`;
  }

  if (svc === 'instagram' && metadata.instagram) {
    const ig = metadata.instagram;
    const type =
      ig.type === 'story' || ig.type === 'post' ? ig.type : 'reel';
    const fields: string[] = [`type: ${type}`];
    if (ig.firstComment?.trim()) {
      fields.push(`firstComment: ${gqlString(ig.firstComment.trim())}`);
    }
    return `, metadata: { instagram: { ${fields.join(', ')} } }`;
  }

  if (svc === 'facebook' && metadata.facebook) {
    const fb = metadata.facebook;
    const type = fb.type === 'post' ? 'post' : 'reel';
    const fields: string[] = [`type: ${type}`];
    if (fb.title?.trim()) fields.push(`title: ${gqlString(fb.title.trim())}`);
    if (fb.firstComment?.trim()) {
      fields.push(`firstComment: ${gqlString(fb.firstComment.trim())}`);
    }
    return `, metadata: { facebook: { ${fields.join(', ')} } }`;
  }

  if (svc === 'linkedin' && metadata.linkedin?.firstComment?.trim()) {
    return `, metadata: { linkedin: { firstComment: ${gqlString(metadata.linkedin.firstComment.trim())} } }`;
  }

  return '';
}

export function createBufferClient(opts: BufferClientOptions) {
  const endpoint = opts.endpoint ?? BUFFER_GRAPHQL_ENDPOINT;
  const uploadsEndpoint = (opts.uploadsEndpoint ?? BUFFER_UPLOADS_ENDPOINT).replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const token = opts.apiKey.trim();

  async function graphql<T>(query: string): Promise<T> {
    if (!token) {
      throw new BufferApiError('unauthorized', 'Buffer API key is empty.', 401);
    }

    let res: Response;
    try {
      res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query }),
        signal: AbortSignal.timeout(timeoutMs),
        cache: 'no-store',
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new BufferApiError(
          'timeout',
          `Buffer API did not respond within ${timeoutMs / 1000}s.`
        );
      }
      throw new BufferApiError(
        'network_error',
        `Could not connect to Buffer API: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (res.status === 401 || res.status === 403) {
      throw new BufferApiError(
        'unauthorized',
        'Buffer rejected this API key. Check Settings → API in your Buffer account.',
        res.status
      );
    }
    if (res.status === 429) {
      throw new BufferApiError(
        'rate_limited',
        'Buffer API rate limit reached. Please retry in a minute.',
        429
      );
    }

    let payload: { data?: T; errors?: Array<{ message?: string }> } | null = null;
    try {
      payload = (await res.json()) as {
        data?: T;
        errors?: Array<{ message?: string }>;
      };
    } catch {
      throw new BufferApiError(
        'invalid_response',
        `Buffer returned HTTP ${res.status} without JSON.`,
        res.status
      );
    }

    if (!res.ok) {
      const msg =
        payload?.errors?.[0]?.message || `Buffer API error (HTTP ${res.status})`;
      throw new BufferApiError('graphql_error', msg, res.status);
    }

    if (Array.isArray(payload?.errors) && payload.errors.length > 0 && !payload.data) {
      throw new BufferApiError(
        'graphql_error',
        payload.errors.map((e) => e.message || 'GraphQL error').join('; '),
        200
      );
    }

    if (!payload?.data) {
      throw new BufferApiError(
        'invalid_response',
        'Buffer returned an empty GraphQL response.',
        res.status
      );
    }

    return payload.data;
  }

  type RawAssetNode = {
    __typename?: string | null;
    id?: string | null;
    source?: string | null;
    mimeType?: string | null;
    thumbnail?: string | null;
  };

  type RawPostNode = {
    id?: string;
    text?: string | null;
    status?: string | null;
    dueAt?: string | null;
    sentAt?: string | null;
    channelId?: string | null;
    metricsUpdatedAt?: string | null;
    assets?: RawAssetNode[] | null;
    metrics?: Array<{
      type?: string | null;
      name?: string | null;
      value?: number | null;
      unit?: string | null;
    }> | null;
  };

  function mapRawPostNode(n: RawPostNode): BufferPostPayload {
    const assets: BufferPostAssetItem[] = Array.isArray(n.assets)
      ? n.assets.map((a) => ({
          kind: inferAssetKind(a?.__typename, a?.mimeType, a?.source),
          id: a?.id ? String(a.id) : null,
          source: a?.source ?? null,
          mimeType: a?.mimeType ?? null,
          thumbnail: a?.thumbnail ?? null,
        }))
      : [];

    return {
      id: String(n.id),
      text: typeof n.text === 'string' ? n.text : '',
      status: (n.status || 'sent').toLowerCase(),
      dueAt: n.dueAt ?? null,
      sentAt: n.sentAt ?? null,
      channelId: String(n.channelId),
      metricsUpdatedAt: n.metricsUpdatedAt ?? null,
      mediaType: deriveMediaType(assets),
      assets,
      metrics: Array.isArray(n.metrics)
        ? n.metrics
            .filter((m) => m && typeof m.value === 'number')
            .map((m) => ({
              type: String(m.type || 'metric'),
              name: m.name ?? null,
              value: Number(m.value ?? 0),
              unit: m.unit ?? null,
            }))
        : [],
    };
  }

  return {
    async getAccount(): Promise<BufferAccountInfo> {
      const data = await graphql<{
        account?: {
          id?: string;
          email?: string | null;
          name?: string | null;
          organizations?: Array<{
            id: string;
            name?: string | null;
            ownerEmail?: string | null;
          }>;
        };
      }>(`
        query GetAccountAndOrgs {
          account {
            id
            email
            name
            organizations {
              id
              name
              ownerEmail
            }
          }
        }
      `);

      const acct = data.account;
      if (!acct) {
        throw new BufferApiError(
          'invalid_response',
          'Could not read account details from Buffer API.'
        );
      }

      const organizations: BufferOrganizationSummary[] = (acct.organizations ?? [])
        .filter((o) => Boolean(o?.id))
        .map((o) => ({
          id: String(o.id),
          name: o.name?.trim() || 'Default Organization',
          ownerEmail: o.ownerEmail ?? null,
        }));

      return {
        id: String(acct.id || ''),
        email: acct.email ?? null,
        name: acct.name ?? null,
        organizations,
      };
    },

    async getChannels(organizationId: string): Promise<BufferChannelPayload[]> {
      const data = await graphql<{
        channels?: Array<{
          id: string;
          name?: string | null;
          displayName?: string | null;
          service?: string | null;
          avatar?: string | null;
          isQueuePaused?: boolean | null;
        }>;
      }>(`
        query GetChannels {
          channels(input: { organizationId: ${gqlString(organizationId)} }) {
            id
            name
            displayName
            service
            avatar
            isQueuePaused
          }
        }
      `);

      return (data.channels ?? [])
        .filter((c) => Boolean(c?.id))
        .map((c) => ({
          id: String(c.id),
          name: c.name?.trim() || c.displayName?.trim() || 'Social Channel',
          displayName: c.displayName?.trim() || c.name?.trim() || null,
          service: normalizeServiceName(c.service),
          avatar: c.avatar ?? null,
          isQueuePaused: Boolean(c.isQueuePaused),
        }));
    },

    async getPosts(
      organizationId: string,
      opts: { first?: number; channelIds?: string[] } = {}
    ): Promise<BufferPostsResult> {
      const first = Math.max(1, Math.min(100, opts.first ?? 60));
      const channelFilter =
        opts.channelIds && opts.channelIds.length > 0
          ? `, channelIds: [${opts.channelIds.map(gqlString).join(', ')}]`
          : '';

      const buildQuery = (includeMetrics: boolean, includeAssets: boolean) => `
        query GetOrganizationPosts {
          posts(
            first: ${first}
            input: {
              organizationId: ${gqlString(organizationId)}
              filter: { status: [sent, scheduled]${channelFilter} }
            }
          ) {
            edges {
              node {
                id
                text
                status
                dueAt
                sentAt
                channelId
                ${
                  includeAssets
                    ? `assets {
                  __typename
                  id
                  source
                  mimeType
                  ... on VideoAsset {
                    thumbnail
                  }
                }`
                    : ''
                }
                ${
                  includeMetrics
                    ? `metricsUpdatedAt
                metrics {
                  type
                  name
                  value
                  unit
                }`
                    : ''
                }
              }
            }
          }
        }
      `;

      type RawPostsResp = {
        posts?: {
          edges?: Array<{
            node?: RawPostNode;
          }>;
        };
      };

      const mapEdges = (resp: RawPostsResp): BufferPostPayload[] =>
        (resp.posts?.edges ?? [])
          .map((e) => e.node)
          .filter((n): n is NonNullable<typeof n> => Boolean(n?.id && n?.channelId))
          .map(mapRawPostNode);

      // 3-tier graceful fallback:
      //  1. Metrics + Assets (full video performance tracking)
      //  2. Assets without Metrics (key lacks insightsRead scope)
      //  3. Minimal post fields only (older schema / restricted scope)
      try {
        const full = await graphql<RawPostsResp>(buildQuery(true, true));
        return { posts: mapEdges(full), insightsAvailable: true };
      } catch (err) {
        if (!(err instanceof BufferApiError) || err.code !== 'graphql_error') {
          throw err;
        }
        try {
          const withoutMetrics = await graphql<RawPostsResp>(buildQuery(false, true));
          return { posts: mapEdges(withoutMetrics), insightsAvailable: false };
        } catch (err2) {
          if (!(err2 instanceof BufferApiError) || err2.code !== 'graphql_error') {
            throw err2;
          }
          const minimal = await graphql<RawPostsResp>(buildQuery(false, false));
          return { posts: mapEdges(minimal), insightsAvailable: false };
        }
      }
    },

    /**
     * Fetches a single post's latest live performance metrics from Buffer.
     */
    async getPostById(postId: string): Promise<BufferPostPayload | null> {
      const buildQuery = (includeMetrics: boolean) => `
        query GetSinglePost {
          post(input: { id: ${gqlString(postId)} }) {
            id
            text
            status
            dueAt
            sentAt
            channelId
            assets {
              __typename
              id
              source
              mimeType
              ... on VideoAsset {
                thumbnail
              }
            }
            ${
              includeMetrics
                ? `metricsUpdatedAt
            metrics {
              type
              name
              value
              unit
            }`
                : ''
            }
          }
        }
      `;

      try {
        const data = await graphql<{ post?: RawPostNode | null }>(buildQuery(true));
        if (!data.post?.id || !data.post?.channelId) return null;
        return mapRawPostNode(data.post);
      } catch (err) {
        if (err instanceof BufferApiError && err.code === 'graphql_error') {
          const fallback = await graphql<{ post?: RawPostNode | null }>(buildQuery(false));
          if (!fallback.post?.id || !fallback.post?.channelId) return null;
          return mapRawPostNode(fallback.post);
        }
        throw err;
      }
    },

    /**
     * Uploads a local video file directly to Buffer's Tus 1.0.0 media upload
     * service (`https://uploads.buffer.com/uploads`) and returns the Buffer
     * asset ID ready to pass into `createPost`.
     */
    async uploadVideoFile(input: {
      bytes: Uint8Array;
      filename: string;
      organizationId: string;
      mimeType?: string;
    }): Promise<BufferUploadedAsset> {
      if (!token) {
        throw new BufferApiError('unauthorized', 'Buffer API key is empty.', 401);
      }
      if (input.bytes.byteLength === 0) {
        throw new BufferApiError('upload_error', 'Video file is empty.', 400);
      }
      if (input.bytes.byteLength > 100 * 1024 * 1024) {
        throw new BufferApiError(
          'upload_error',
          'Direct video upload exceeds the 100 MB single-request limit. Host the video at a public HTTPS URL and use URL import instead.',
          413
        );
      }

      const safeFilename = input.filename.trim() || 'video.mp4';
      const uploadMetadata = [
        `filename ${encodeBase64Utf8(safeFilename)}`,
        `organizationId ${encodeBase64Utf8(input.organizationId)}`,
        ...(input.mimeType
          ? [`filetype ${encodeBase64Utf8(input.mimeType)}`]
          : []),
      ].join(',');

      let res: Response;
      try {
        res = await fetchImpl(`${uploadsEndpoint}/uploads`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Tus-Resumable': '1.0.0',
            'Content-Type': 'application/offset+octet-stream',
            'Upload-Length': String(input.bytes.byteLength),
            'Upload-Metadata': uploadMetadata,
          },
          body: Buffer.from(input.bytes),
          signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
          cache: 'no-store',
        });
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'TimeoutError' || name === 'AbortError') {
          throw new BufferApiError(
            'timeout',
            'Buffer video upload timed out. Try a smaller file or import via public URL.'
          );
        }
        throw new BufferApiError(
          'network_error',
          `Could not reach Buffer upload service: ${err instanceof Error ? err.message : String(err)}`
        );
      }

      if (res.status === 401 || res.status === 403) {
        const errPayload = (await res.json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        const detail = errPayload?.error || errPayload?.message;
        const msg =
          res.status === 403
            ? `Buffer denied video upload (403 — missing API key scopes). Generate a new Buffer API key with assets:write and assets:read enabled, then update your key.${detail ? ` (${detail})` : ''}`
            : `Buffer rejected your API key (401). Update your Buffer Personal API key.${detail ? ` (${detail})` : ''}`;
        throw new BufferApiError('unauthorized', msg, res.status);
      }
      if (res.status === 429) {
        throw new BufferApiError(
          'rate_limited',
          'Buffer upload rate limit reached. Please retry shortly.',
          429
        );
      }

      const parsed = (await res.json().catch(() => null)) as {
        id?: string;
        status?: string;
        error?: string;
        message?: string;
      } | null;

      if (res.ok && parsed?.id) {
        return {
          id: String(parsed.id),
          status:
            parsed.status === 'processing'
              ? 'processing'
              : parsed.status === 'failed'
                ? 'failed'
                : 'ready',
        };
      }

      // Some Tus deployments respond 201 Created with a Location URL and expect
      // the binary payload in a follow-up PATCH with Upload-Offset: 0.
      const location = res.headers.get('location') || res.headers.get('Location');
      if (res.status === 201 && location) {
        const patchUrl = location.startsWith('http')
          ? location
          : `${uploadsEndpoint}${location.startsWith('/') ? '' : '/'}${location}`;
        const patchRes = await fetchImpl(patchUrl, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Tus-Resumable': '1.0.0',
            'Content-Type': 'application/offset+octet-stream',
            'Upload-Offset': '0',
          },
          body: Buffer.from(input.bytes),
          signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
          cache: 'no-store',
        });

        const patchBody = (await patchRes.json().catch(() => null)) as {
          id?: string;
          status?: string;
          error?: string;
        } | null;

        if (patchRes.ok) {
          const fallbackId = location.split('/').filter(Boolean).pop() ?? '';
          const id = patchBody?.id ? String(patchBody.id) : fallbackId;
          if (id) {
            return {
              id,
              status: patchBody?.status === 'processing' ? 'processing' : 'ready',
            };
          }
        }
        throw new BufferApiError(
          'upload_error',
          patchBody?.error || `Buffer chunk upload failed (HTTP ${patchRes.status}).`,
          patchRes.status
        );
      }

      throw new BufferApiError(
        'upload_error',
        parsed?.error ||
          parsed?.message ||
          `Buffer video upload failed (HTTP ${res.status}).`,
        res.status
      );
    },

    /**
     * Instructs Buffer's upload service (`https://uploads.buffer.com/uploads/url`)
     * to ingest a video directly from a publicly-accessible HTTPS URL.
     */
    async uploadVideoFromUrl(input: {
      url: string;
      filename: string;
      organizationId: string;
      waitSeconds?: number;
    }): Promise<BufferUploadedAsset> {
      if (!token) {
        throw new BufferApiError('unauthorized', 'Buffer API key is empty.', 401);
      }

      const waitSecs = Math.max(5, Math.min(30, input.waitSeconds ?? 30));
      let res: Response;
      try {
        res = await fetchImpl(`${uploadsEndpoint}/uploads/url`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Prefer: `wait=${waitSecs}`,
          },
          body: JSON.stringify({
            url: input.url,
            metadata: {
              filename: input.filename.trim() || 'video.mp4',
              organizationId: input.organizationId,
            },
          }),
          signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
          cache: 'no-store',
        });
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'TimeoutError' || name === 'AbortError') {
          throw new BufferApiError(
            'timeout',
            'Buffer URL video import timed out while downloading your video.'
          );
        }
        throw new BufferApiError(
          'network_error',
          `Could not reach Buffer upload service: ${err instanceof Error ? err.message : String(err)}`
        );
      }

      if (res.status === 401 || res.status === 403) {
        const errPayload = (await res.json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        const detail = errPayload?.error || errPayload?.message;
        const msg =
          res.status === 403
            ? `Buffer denied URL video import (403 — missing API key scopes). Generate a new Buffer API key with assets:write and assets:read enabled, then click "API Key" to update it.${detail ? ` (${detail})` : ''}`
            : `Buffer rejected your API key (401). Update your Buffer Personal API key.${detail ? ` (${detail})` : ''}`;
        throw new BufferApiError('unauthorized', msg, res.status);
      }
      if (res.status === 429) {
        throw new BufferApiError(
          'rate_limited',
          'Buffer upload rate limit reached. Please retry shortly.',
          429
        );
      }

      const payload = (await res.json().catch(() => null)) as {
        id?: string;
        status?: string;
        error?: string;
        message?: string;
      } | null;

      if ((res.status === 200 || res.status === 201 || res.status === 202) && payload?.id) {
        return {
          id: String(payload.id),
          status:
            res.status === 202 || payload.status === 'processing'
              ? 'processing'
              : payload.status === 'failed'
                ? 'failed'
                : 'ready',
        };
      }

      throw new BufferApiError(
        'upload_error',
        payload?.error ||
          payload?.message ||
          `Buffer could not ingest the video URL (HTTP ${res.status}).`,
        res.status
      );
    },

    /**
     * Checks processing readiness of a Buffer media asset ID.
     */
    async getAssetStatus(
      organizationId: string,
      assetId: string
    ): Promise<'ready' | 'processing' | 'failed'> {
      const data = await graphql<{
        assets?: Array<{ id?: string; status?: string | null }>;
      }>(`
        query CheckAssetStatus {
          assets(input: { organizationId: ${gqlString(organizationId)}, ids: [${gqlString(assetId)}] }) {
            id
            status
          }
        }
      `);
      const match = (data.assets ?? []).find((a) => a?.id === assetId);
      const st = (match?.status || 'ready').toLowerCase();
      if (st === 'processing' || st === 'uploading' || st === 'pending') return 'processing';
      if (st === 'failed' || st === 'error') return 'failed';
      return 'ready';
    },

    async createPost(input: {
      channelId: string;
      text: string;
      mode?: 'addToQueue' | 'shareNow' | 'customScheduled';
      schedulingType?: 'automatic' | 'notification';
      dueAt?: string;
      service?: string;
      videoAsset?: {
        id: string;
        thumbnailOffsetMs?: number;
      };
      metadata?: VideoPublishMetadata;
    }): Promise<{ id: string; text: string; dueAt?: string | null; status?: string | null }> {
      const mode = input.mode ?? 'addToQueue';
      const schedulingType =
        input.schedulingType === 'notification' ? 'notification' : 'automatic';
      const duePart =
        mode === 'customScheduled' && input.dueAt
          ? `, dueAt: ${gqlString(input.dueAt)}`
          : '';

      let assetsPart = '';
      if (input.videoAsset?.id) {
        const thumbPart =
          typeof input.videoAsset.thumbnailOffsetMs === 'number' &&
          Number.isFinite(input.videoAsset.thumbnailOffsetMs) &&
          input.videoAsset.thumbnailOffsetMs >= 0
            ? `, metadata: { thumbnailOffset: ${Math.round(input.videoAsset.thumbnailOffsetMs)} }`
            : '';
        assetsPart = `, assets: [{ video: { id: ${gqlString(input.videoAsset.id)}${thumbPart} } }]`;
      }

      const metadataPart = buildMetadataGraphqlInput(input.service, input.metadata);

      const data = await graphql<{
        createPost?: {
          __typename?: string;
          post?: { id?: string; text?: string; dueAt?: string | null; status?: string | null };
          message?: string;
        };
      }>(`
        mutation CreateOmnichannelPost {
          createPost(input: {
            text: ${gqlString(input.text)},
            channelId: ${gqlString(input.channelId)},
            schedulingType: ${schedulingType},
            mode: ${mode}${duePart}${assetsPart}${metadataPart}
          }) {
            __typename
            ... on PostActionSuccess {
              post {
                id
                text
                dueAt
                status
              }
            }
            ... on MutationError {
              message
            }
            ... on Error {
              message
            }
          }
        }
      `);

      const res = data.createPost;
      if (res?.post?.id) {
        return {
          id: String(res.post.id),
          text: res.post.text ?? input.text,
          dueAt: res.post.dueAt ?? input.dueAt ?? null,
          status: res.post.status ?? null,
        };
      }
      throw new BufferApiError(
        'graphql_error',
        res?.message || 'Buffer could not schedule this post.'
      );
    },

    /**
     * Updates a scheduled post's caption and/or scheduled timestamp (`dueAt`)
     * directly in Buffer via `editPost`.
     */
    async editPost(input: {
      postId: string;
      text?: string;
      dueAt?: string;
    }): Promise<{ id: string; text: string; dueAt: string | null }> {
      const fields: string[] = [`id: ${gqlString(input.postId)}`];
      if (typeof input.text === 'string') {
        fields.push(`text: ${gqlString(input.text)}`);
      }
      if (typeof input.dueAt === 'string' && input.dueAt.trim()) {
        fields.push(`dueAt: ${gqlString(input.dueAt.trim())}`);
      }

      const data = await graphql<{
        editPost?: {
          __typename?: string;
          post?: { id?: string; text?: string; dueAt?: string | null };
          message?: string;
        };
      }>(`
        mutation EditScheduledPost {
          editPost(input: { ${fields.join(', ')} }) {
            __typename
            ... on PostActionSuccess {
              post {
                id
                text
                dueAt
              }
            }
            ... on MutationError {
              message
            }
            ... on Error {
              message
            }
          }
        }
      `);

      const res = data.editPost;
      if (res?.post?.id) {
        return {
          id: String(res.post.id),
          text: res.post.text ?? input.text ?? '',
          dueAt: res.post.dueAt ?? input.dueAt ?? null,
        };
      }
      throw new BufferApiError(
        'graphql_error',
        res?.message || 'Buffer could not update this scheduled post.'
      );
    },

    /**
     * Permanently deletes/cancels a post from Buffer via `deletePost`.
     */
    async deletePost(postId: string): Promise<{ id: string }> {
      const data = await graphql<{
        deletePost?: {
          __typename?: string;
          id?: string;
          message?: string;
        };
      }>(`
        mutation DeleteScheduledPost {
          deletePost(input: { id: ${gqlString(postId)} }) {
            __typename
            ... on DeletePostSuccess {
              id
            }
            ... on MutationError {
              message
            }
            ... on Error {
              message
            }
          }
        }
      `);

      const res = data.deletePost;
      if (res?.id) {
        return { id: String(res.id) };
      }
      throw new BufferApiError(
        'graphql_error',
        res?.message || 'Buffer could not delete this post.'
      );
    },
  };
}
