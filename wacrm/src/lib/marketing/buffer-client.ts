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
const UPLOAD_TIMEOUT_MS = 180_000;
const THUMBNAIL_OFFSET_SERVICES = new Set(['instagram', 'tiktok', 'pinterest']);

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
  source?: string | null;
  thumbnail?: string | null;
  durationSeconds?: number | null;
  mimeType?: string | null;
  size?: number | null;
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
    isAiGenerated?: boolean;
    isBrandedContent?: boolean;
    isBrandOrganic?: boolean;
  };
  instagram?: {
    type?: 'reel' | 'story' | 'post';
    shouldShareToFeed?: boolean;
    firstComment?: string;
  };
  facebook?: {
    type?: 'reel' | 'post' | 'story';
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
  let avgWatchTimeSeconds = 0;
  let completionRate = 0;
  let reactions = 0;
  let likesSubcount = 0;
  let comments = 0;
  let shares = 0;
  let saves = 0;
  let clicks = 0;

  for (const m of metrics) {
    const val = Number(m.value ?? 0);
    if (!Number.isFinite(val) || val < 0) continue;
    const rawType = (m.type || '').trim();
    const key = `${rawType} ${m.name || ''}`.toLowerCase();
    const unit = (m.unit || '').toLowerCase();

    if (
      key.includes('completion') ||
      (key.includes('retention') && unit === 'percentage')
    ) {
      completionRate = Math.min(100, Math.max(completionRate, Math.round(val * 100) / 100));
    } else if (rawType === 'totalTimeWatched') {
      // Buffer docs: totalTimeWatched is reported in minutes on LinkedIn, TikTok, Instagram Reels
      const seconds = unit === 'seconds' ? Math.round(val) : Math.round(val * 60);
      watchTimeSeconds = Math.max(watchTimeSeconds, seconds);
    } else if (rawType === 'averageTimeWatched') {
      // Buffer docs: averageTimeWatched is reported in seconds
      avgWatchTimeSeconds = Math.max(avgWatchTimeSeconds, Math.round(val));
    } else if (
      key.includes('watch_time') ||
      key.includes('watch time') ||
      key.includes('watchtime') ||
      key.includes('play_time') ||
      key.includes('play time')
    ) {
      const seconds = key.includes('ms') || val > 86_400_000 ? Math.round(val / 1000) : Math.round(val);
      watchTimeSeconds = Math.max(watchTimeSeconds, seconds);
    } else if (
      rawType === 'views' ||
      rawType === 'viewers' ||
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
    } else if (rawType === 'likes') {
      // Facebook reports `likes` as a subcount of `reactions` — track separately to avoid double-counting
      likesSubcount += Math.round(val);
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

  const finalReactions = reactions > 0 ? reactions : likesSubcount;
  const totalEngagements = finalReactions + comments + shares + saves + clicks;
  return {
    impressions,
    reach: reach || impressions,
    videoViews,
    watchTimeSeconds: watchTimeSeconds || avgWatchTimeSeconds,
    completionRate,
    reactions: finalReactions,
    comments,
    shares,
    saves,
    clicks,
    totalEngagements,
  };
}

/**
 * Sanitizes text for YouTube title/description rules (no `<` or `>`, optional max len).
 */
function sanitizeYouTubeText(value: string, maxLen?: number): string {
  const cleaned = value.replace(/[<>]/g, '').trim();
  return maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

/**
 * Serializes channel-specific Buffer `metadata: { ... }` GraphQL input strictly
 * conforming to Buffer's live `PostInputMetaData` schema:
 *   - YoutubePostMetadataInput: title, type, categoryId, privacy, madeForKids, notifySubscribers, embeddable
 *   - TikTokPostMetadataInput: isAiGenerated, isBrandedContent, isBrandOrganic (NO `type`; `title` is photo-only)
 *   - InstagramPostMetadataInput: type!, shouldShareToFeed!, firstComment
 *   - FacebookPostMetadataInput: type! (reel|post|story), firstComment (only on `post`; NO `title`)
 *   - LinkedInPostMetadataInput: firstComment
 */
function buildMetadataGraphqlInput(
  service: string | undefined,
  metadata: VideoPublishMetadata | undefined,
  hasVideoAsset = false
): string {
  const svc = normalizeServiceName(service);

  if (svc === 'youtube' && metadata?.youtube) {
    const yt = metadata.youtube;
    const safeTitle = sanitizeYouTubeText(yt.title || 'Video Update', 100) || 'Video Update';
    const fields: string[] = [
      `title: ${gqlString(safeTitle)}`,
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

  if (svc === 'tiktok' && metadata?.tiktok) {
    const tt = metadata.tiktok;
    const fields: string[] = [];
    if (typeof tt.isAiGenerated === 'boolean') {
      fields.push(`isAiGenerated: ${tt.isAiGenerated}`);
    }
    if (typeof tt.isBrandedContent === 'boolean') {
      fields.push(`isBrandedContent: ${tt.isBrandedContent}`);
    }
    if (typeof tt.isBrandOrganic === 'boolean') {
      fields.push(`isBrandOrganic: ${tt.isBrandOrganic}`);
    }
    if (fields.length === 0) return '';
    return `, metadata: { tiktok: { ${fields.join(', ')} } }`;
  }

  if (svc === 'instagram' && (metadata?.instagram || hasVideoAsset)) {
    const ig = metadata?.instagram;
    const type =
      ig?.type === 'story' || ig?.type === 'post' ? ig.type : 'reel';
    const shouldShareToFeed = ig?.shouldShareToFeed !== false;
    const fields: string[] = [
      `type: ${type}`,
      `shouldShareToFeed: ${shouldShareToFeed}`,
    ];
    if (type !== 'story' && ig?.firstComment?.trim()) {
      fields.push(`firstComment: ${gqlString(ig.firstComment.trim().slice(0, 2200))}`);
    }
    return `, metadata: { instagram: { ${fields.join(', ')} } }`;
  }

  if (svc === 'facebook' && (metadata?.facebook || hasVideoAsset)) {
    const fb = metadata?.facebook;
    const type =
      fb?.type === 'post' || fb?.type === 'story' ? fb.type : 'reel';
    const fields: string[] = [`type: ${type}`];
    // Per Buffer API rules: Facebook Stories and Reels cannot include a first comment.
    if (type === 'post' && fb?.firstComment?.trim()) {
      fields.push(`firstComment: ${gqlString(fb.firstComment.trim().slice(0, 5000))}`);
    }
    return `, metadata: { facebook: { ${fields.join(', ')} } }`;
  }

  if (svc === 'linkedin' && metadata?.linkedin?.firstComment?.trim()) {
    return `, metadata: { linkedin: { firstComment: ${gqlString(metadata.linkedin.firstComment.trim().slice(0, 1250))} } }`;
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
     * asset metadata ready to pass into `createPost`.
     *
     * Supports zero-copy streaming (`stream` + `byteLength`) as well as
     * in-memory `Uint8Array` (`bytes`) up to Buffer's 100 MB single-request limit.
     */
    async uploadVideoFile(input: {
      bytes?: Uint8Array;
      stream?: ReadableStream<Uint8Array>;
      byteLength?: number;
      filename: string;
      organizationId: string;
      mimeType?: string;
    }): Promise<BufferUploadedAsset> {
      if (!token) {
        throw new BufferApiError('unauthorized', 'Buffer API key is empty.', 401);
      }

      const byteLength =
        typeof input.byteLength === 'number' && Number.isFinite(input.byteLength)
          ? Math.round(input.byteLength)
          : input.bytes?.byteLength ?? 0;

      if (byteLength <= 0 || (!input.bytes && !input.stream)) {
        throw new BufferApiError('upload_error', 'Video file is empty.', 400);
      }
      if (byteLength > 100 * 1024 * 1024) {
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

      type RawUploadAsset = {
        id?: string;
        status?: string;
        source?: string | null;
        thumbnail?: string | null;
        mimeType?: string | null;
        size?: number | null;
        video?: { durationMs?: number | null } | null;
        error?: string;
        message?: string;
        requiredScopes?: string[];
        grantedScopes?: string[];
      };

      const parseUploadErrorBody = async (
        response: Response
      ): Promise<{ json: RawUploadAsset | null; text: string }> => {
        const rawText = await response.text().catch(() => '');
        if (!rawText) return { json: null, text: '' };
        try {
          return { json: JSON.parse(rawText) as RawUploadAsset, text: rawText };
        } catch {
          return { json: null, text: rawText.trim().slice(0, 300) };
        }
      };

      const toUploadedAsset = (parsed: RawUploadAsset): BufferUploadedAsset => {
        const durationMs = Number(parsed.video?.durationMs ?? 0);
        return {
          id: String(parsed.id),
          status:
            parsed.status === 'processing'
              ? 'processing'
              : parsed.status === 'failed'
                ? 'failed'
                : 'ready',
          source: parsed.source ?? null,
          thumbnail: parsed.thumbnail ?? null,
          mimeType: parsed.mimeType ?? input.mimeType ?? null,
          size: typeof parsed.size === 'number' ? parsed.size : byteLength,
          durationSeconds:
            Number.isFinite(durationMs) && durationMs > 0
              ? Math.round(durationMs / 1000)
              : null,
        };
      };

      const requestBody: BodyInit = input.stream
        ? (input.stream as unknown as BodyInit)
        : (Buffer.from(
            input.bytes!.buffer,
            input.bytes!.byteOffset,
            input.bytes!.byteLength
          ) as unknown as BodyInit);

      const requestInit: RequestInit & { duplex?: 'half' } = {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Tus-Resumable': '1.0.0',
          'Content-Type': 'application/offset+octet-stream',
          'Upload-Length': String(byteLength),
          'Content-Length': String(byteLength),
          'Upload-Metadata': uploadMetadata,
        },
        body: requestBody,
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        cache: 'no-store',
        ...(input.stream ? { duplex: 'half' as const } : {}),
      };

      let res: Response;
      try {
        res = await fetchImpl(`${uploadsEndpoint}/uploads`, requestInit);
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'TimeoutError' || name === 'AbortError') {
          throw new BufferApiError(
            'timeout',
            'Buffer video upload timed out while processing the video. Try a shorter clip or retry.'
          );
        }
        throw new BufferApiError(
          'network_error',
          `Could not reach Buffer upload service: ${err instanceof Error ? err.message : String(err)}`
        );
      }

      if (res.status === 401 || res.status === 403) {
        const { json: errPayload, text: rawErrText } = await parseUploadErrorBody(res);
        const required = errPayload?.requiredScopes?.length
          ? ` Required scopes: ${errPayload.requiredScopes.join(', ')}.`
          : '';
        const detail = errPayload?.error || errPayload?.message || rawErrText;
        const msg =
          res.status === 403
            ? `Buffer denied video upload (403 — missing API key scopes).${required} Generate a new Buffer API key with assets:write and assets:read enabled, then click "API Key" to update it.${detail ? ` (${detail})` : ''}`
            : `Buffer rejected your API key (401). Update your Buffer Personal API key.${detail ? ` (${detail})` : ''}`;
        throw new BufferApiError('unauthorized', msg, res.status);
      }
      if (res.status === 429) {
        const retryAfter = res.headers.get('retry-after');
        throw new BufferApiError(
          'rate_limited',
          retryAfter
            ? `Buffer upload rate limit reached. Retry in ${retryAfter}s.`
            : 'Buffer upload rate limit reached. Please retry shortly.',
          429
        );
      }

      const { json: parsed, text: rawText } = await parseUploadErrorBody(res);

      if (res.ok && parsed?.id) {
        return toUploadedAsset(parsed);
      }

      // Per Tus 1.0.0: if 201 Created already shows Upload-Offset >= byteLength,
      // the full payload was accepted in the POST — do NOT resend PATCH at offset 0.
      const location = res.headers.get('location') || res.headers.get('Location');
      const serverOffsetRaw = res.headers.get('upload-offset');
      const serverOffset = serverOffsetRaw !== null ? Number(serverOffsetRaw) : NaN;

      if (res.status === 201 && location) {
        if (Number.isFinite(serverOffset) && serverOffset >= byteLength) {
          const fallbackId = location.split('/').filter(Boolean).pop() ?? '';
          if (fallbackId) {
            return {
              id: fallbackId,
              status: 'ready',
              mimeType: input.mimeType ?? null,
              size: byteLength,
            };
          }
        }

        // Only issue follow-up PATCH if the server accepted 0 bytes on POST and we have bytes in memory
        if (input.bytes && (!Number.isFinite(serverOffset) || serverOffset === 0)) {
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
            body: Buffer.from(
              input.bytes.buffer,
              input.bytes.byteOffset,
              input.bytes.byteLength
            ) as unknown as BodyInit,
            signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
            cache: 'no-store',
          });

          const { json: patchBody, text: patchText } = await parseUploadErrorBody(patchRes);

          if (patchRes.ok) {
            if (patchBody?.id) {
              return toUploadedAsset(patchBody);
            }
            const fallbackId = location.split('/').filter(Boolean).pop() ?? '';
            if (fallbackId) {
              return {
                id: fallbackId,
                status: 'ready',
                mimeType: input.mimeType ?? null,
                size: byteLength,
              };
            }
          }
          throw new BufferApiError(
            'upload_error',
            patchBody?.error ||
              patchBody?.message ||
              patchText ||
              `Buffer chunk upload failed (HTTP ${patchRes.status}).`,
            patchRes.status
          );
        }
      }

      throw new BufferApiError(
        'upload_error',
        parsed?.error ||
          parsed?.message ||
          rawText ||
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

      const waitSecs = Math.max(5, Math.min(60, input.waitSeconds ?? 60));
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

      const rawText = await res.text().catch(() => '');
      let payload: {
        id?: string;
        status?: string;
        source?: string | null;
        thumbnail?: string | null;
        mimeType?: string | null;
        size?: number | null;
        video?: { durationMs?: number | null } | null;
        error?: string;
        message?: string;
        requiredScopes?: string[];
      } | null = null;
      if (rawText) {
        try {
          payload = JSON.parse(rawText);
        } catch {
          payload = null;
        }
      }

      if (res.status === 401 || res.status === 403) {
        const required = payload?.requiredScopes?.length
          ? ` Required scopes: ${payload.requiredScopes.join(', ')}.`
          : '';
        const detail = payload?.error || payload?.message || rawText.trim().slice(0, 240);
        const msg =
          res.status === 403
            ? `Buffer denied URL video import (403 — missing API key scopes).${required} Generate a new Buffer API key with assets:write and assets:read enabled, then click "API Key" to update it.${detail ? ` (${detail})` : ''}`
            : `Buffer rejected your API key (401). Update your Buffer Personal API key.${detail ? ` (${detail})` : ''}`;
        throw new BufferApiError('unauthorized', msg, res.status);
      }
      if (res.status === 429) {
        const retryAfter = res.headers.get('retry-after');
        throw new BufferApiError(
          'rate_limited',
          retryAfter
            ? `Buffer upload rate limit reached. Retry in ${retryAfter}s.`
            : 'Buffer upload rate limit reached. Please retry shortly.',
          429
        );
      }

      if ((res.status === 200 || res.status === 201 || res.status === 202) && payload?.id) {
        const durationMs = Number(payload.video?.durationMs ?? 0);
        return {
          id: String(payload.id),
          status:
            res.status === 202 || payload.status === 'processing'
              ? 'processing'
              : payload.status === 'failed'
                ? 'failed'
                : 'ready',
          source: payload.source ?? input.url,
          thumbnail: payload.thumbnail ?? null,
          mimeType: payload.mimeType ?? 'video/mp4',
          size: typeof payload.size === 'number' ? payload.size : null,
          durationSeconds:
            Number.isFinite(durationMs) && durationMs > 0
              ? Math.round(durationMs / 1000)
              : null,
        };
      }

      throw new BufferApiError(
        'upload_error',
        payload?.error ||
          payload?.message ||
          rawText.trim().slice(0, 300) ||
          `Buffer could not ingest the video URL (HTTP ${res.status}).`,
        res.status
      );
    },

    /**
     * Checks processing readiness of a Buffer media asset ID via
     * `Query.assets` (`AssetsConnection { edges { node { id status ... } } }`).
     */
    async getAssetStatus(
      organizationId: string,
      assetId: string
    ): Promise<'ready' | 'processing' | 'failed'> {
      const data = await graphql<{
        assets?: {
          edges?: Array<{
            node?: { id?: string; status?: string | null } | null;
          }>;
        };
      }>(`
        query CheckAssetStatus {
          assets(input: { organizationId: ${gqlString(organizationId)}, ids: [${gqlString(assetId)}] }) {
            edges {
              node {
                id
                status
              }
            }
          }
        }
      `);
      const nodes = (data.assets?.edges ?? [])
        .map((e) => e?.node)
        .filter((n): n is NonNullable<typeof n> => Boolean(n?.id));
      const match = nodes.find((a) => a.id === assetId);
      if (!match) return 'failed';
      const st = (match.status || 'ready').toLowerCase();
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
    }): Promise<{
      id: string;
      text: string;
      dueAt?: string | null;
      status?: string | null;
      schedulingType?: 'automatic' | 'notification';
    }> {
      const mode = input.mode ?? 'addToQueue';
      const svc = normalizeServiceName(input.service);
      const initialSchedulingType =
        input.schedulingType === 'notification' ? 'notification' : 'automatic';
      const duePart =
        mode === 'customScheduled' && input.dueAt
          ? `, dueAt: ${gqlString(input.dueAt)}`
          : '';

      // Per Buffer docs: video.metadata.thumbnailOffset is only supported on
      // Instagram, TikTok, and Pinterest (sending it on YouTube/Facebook fails validation).
      let assetsPart = '';
      if (input.videoAsset?.id) {
        const allowThumbOffset = THUMBNAIL_OFFSET_SERVICES.has(svc);
        const thumbPart =
          allowThumbOffset &&
          typeof input.videoAsset.thumbnailOffsetMs === 'number' &&
          Number.isFinite(input.videoAsset.thumbnailOffsetMs) &&
          input.videoAsset.thumbnailOffsetMs > 0
            ? `, metadata: { thumbnailOffset: ${Math.round(input.videoAsset.thumbnailOffsetMs)} }`
            : '';
        assetsPart = `, assets: [{ video: { id: ${gqlString(input.videoAsset.id)}${thumbPart} } }]`;
      }

      const metadataPart = buildMetadataGraphqlInput(
        svc,
        input.metadata,
        Boolean(input.videoAsset?.id)
      );

      const submitWithScheduling = async (
        schedType: 'automatic' | 'notification'
      ) => {
        // Per Buffer docs: YouTube descriptions cannot contain `<` or `>` when
        // published automatically.
        const postText =
          svc === 'youtube' && schedType === 'automatic'
            ? sanitizeYouTubeText(input.text, 5000)
            : input.text;

        const data = await graphql<{
          createPost?: {
            __typename?: string;
            post?: { id?: string; text?: string; dueAt?: string | null; status?: string | null };
            message?: string;
          };
        }>(`
          mutation CreateOmnichannelPost {
            createPost(input: {
              text: ${gqlString(postText)},
              channelId: ${gqlString(input.channelId)},
              schedulingType: ${schedType},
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
            }
          }
        `);

        const res = data.createPost;
        if (res?.post?.id) {
          return {
            id: String(res.post.id),
            text: res.post.text ?? postText,
            dueAt: res.post.dueAt ?? input.dueAt ?? null,
            status: res.post.status ?? null,
            schedulingType: schedType,
          };
        }
        throw new BufferApiError(
          'graphql_error',
          res?.message || 'Buffer could not schedule this post.'
        );
      };

      try {
        return await submitWithScheduling(initialSchedulingType);
      } catch (err) {
        // Channels like Instagram Personal Profiles or Facebook Groups only
        // support `notification` scheduling — automatically retry once if Buffer asks for it.
        if (
          initialSchedulingType === 'automatic' &&
          err instanceof BufferApiError &&
          /notification scheduling|use notification/i.test(err.message)
        ) {
          return await submitWithScheduling('notification');
        }
        throw err;
      }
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
