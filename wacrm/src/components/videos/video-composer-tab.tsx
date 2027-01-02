'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Film,
  FolderOpen,
  Globe,
  Link2,
  Loader2,
  Send,
  SlidersHorizontal,
  TicketPercent,
  Upload,
} from 'lucide-react';
import type {
  BufferChannelRow,
  BufferVideoAssetRow,
  GrowthLink,
  PromoCoupon,
} from '@/types/marketing';
import { formatCurrency } from '@/lib/currency';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { cn } from '@/lib/utils';
import {
  formatBytes,
  formatDurationSeconds,
  getVideoServiceMeta,
} from './video-platform-meta';

interface VideoComposerTabProps {
  channels: BufferChannelRow[];
  assets: BufferVideoAssetRow[];
  links: GrowthLink[];
  coupons: PromoCoupon[];
  preselectedAssetId?: string | null;
  canEdit: boolean;
  onUploaded: () => void;
  onPublished: () => void;
}

type SourceMode = 'file' | 'url' | 'library';
type PublishMode = 'shareNow' | 'addToQueue' | 'customScheduled';

const ALLOWED_VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'm4v', 'avi', 'webm']);
const WEBPAGE_HOSTS = [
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

const YOUTUBE_CATEGORIES = [
  { id: '22', label: 'People & Blogs' },
  { id: '24', label: 'Entertainment' },
  { id: '27', label: 'Education' },
  { id: '28', label: 'Science & Technology' },
  { id: '26', label: 'Howto & Style' },
  { id: '25', label: 'News & Politics' },
  { id: '17', label: 'Sports' },
  { id: '10', label: 'Music' },
];

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Streams a raw binary video File to `/api/videos/upload` with real-time
 * upload progress via XMLHttpRequest (bypasses multipart/FormData overhead).
 */
function streamVideoFileUpload(
  file: File,
  meta: {
    title: string;
    thumbnailOffsetMs: number;
    durationSeconds?: number;
  },
  onProgress: (pct: number, loadedBytes: number, stage: 'uploading' | 'processing') => void,
): Promise<BufferVideoAssetRow> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/videos/upload', true);
    xhr.responseType = 'text';
    xhr.timeout = 180_000;

    xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
    xhr.setRequestHeader('X-Video-Filename', encodeURIComponent(file.name));
    xhr.setRequestHeader('X-Video-Title', encodeURIComponent(meta.title));
    xhr.setRequestHeader('X-Video-Size', String(file.size));
    xhr.setRequestHeader('X-Video-Thumbnail-Offset-Ms', String(meta.thumbnailOffsetMs));
    if (meta.durationSeconds && meta.durationSeconds > 0) {
      xhr.setRequestHeader('X-Video-Duration-Seconds', String(Math.round(meta.durationSeconds)));
    }

    xhr.upload.onprogress = (ev) => {
      if (!ev.lengthComputable) return;
      const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
      onProgress(pct, ev.loaded, pct >= 99 ? 'processing' : 'uploading');
    };
    xhr.upload.onload = () => {
      onProgress(100, file.size, 'processing');
    };

    xhr.onload = () => {
      let data: { asset?: BufferVideoAssetRow; error?: string } | null = null;
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && data?.asset) {
        resolve(data.asset);
      } else {
        reject(
          new Error(
            data?.error ||
              (xhr.status === 413
                ? 'Video exceeds the 100 MB direct upload limit.'
                : `Video upload failed (HTTP ${xhr.status}).`),
          ),
        );
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading video. Check your connection and retry.'));
    };
    xhr.ontimeout = () => {
      reject(new Error('Upload timed out while Buffer was processing the video. Try a smaller clip or retry.'));
    };

    xhr.send(file);
  });
}

export function VideoComposerTab({
  channels,
  assets,
  links,
  coupons,
  preselectedAssetId,
  canEdit,
  onUploaded,
  onPublished,
}: VideoComposerTabProps) {
  const [sourceMode, setSourceMode] = useState<SourceMode>(
    preselectedAssetId ? 'library' : 'file',
  );

  // Local file upload state
  const [localFile, setLocalFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [localDurationSec, setLocalDurationSec] = useState<number>(0);
  const [thumbOffsetMs, setThumbOffsetMs] = useState<number>(1000);
  const videoPreviewRef = useRef<HTMLVideoElement>(null);

  // URL import state
  const [importUrl, setImportUrl] = useState('');
  const [videoTitle, setVideoTitle] = useState('');

  // Active uploaded Buffer asset & upload progress
  const [selectedAssetId, setSelectedAssetId] = useState<string>(
    preselectedAssetId ?? '',
  );
  const [uploadedAssetCache, setUploadedAssetCache] = useState<BufferVideoAssetRow | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    pct: number;
    loadedBytes: number;
    stage: 'uploading' | 'processing';
  } | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);

  // Sync external preselection from Library -> "Schedule Again", once: this
  // effect also runs when the title or the library changes, and must not
  // swap the video picked since for the preselected one.
  const appliedPreselection = useRef<string | null>(null);
  useEffect(() => {
    if (preselectedAssetId && appliedPreselection.current !== preselectedAssetId) {
      appliedPreselection.current = preselectedAssetId;
      setSourceMode('library');
      setSelectedAssetId(preselectedAssetId);
      const match = assets.find((a) => a.id === preselectedAssetId);
      if (match?.title && !videoTitle) setVideoTitle(match.title);
      if (typeof match?.thumbnail_offset_ms === 'number') {
        setThumbOffsetMs(match.thumbnail_offset_ms);
      }
    }
  }, [preselectedAssetId, assets, videoTitle]);

  // Cleanup object URL on unmount / file change
  useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    };
  }, [localPreviewUrl]);

  // Channel selection & caption
  const [selectedChannelIds, setSelectedChannelIds] = useState<string[]>([]);
  const [caption, setCaption] = useState('');

  // Scheduling
  const [publishMode, setPublishMode] = useState<PublishMode>('customScheduled');
  const [scheduledLocal, setScheduledLocal] = useState<string>(() => {
    const next = new Date(Date.now() + 2 * 3600_000);
    next.setMinutes(0, 0, 0);
    return toLocalDateTimeInput(next);
  });

  // Platform-specific metadata (strictly matched to Buffer GraphQL schema)
  const [ytTitle, setYtTitle] = useState('');
  const [ytType, setYtType] = useState<'short' | 'regularVideo'>('short');
  const [ytCategory, setYtCategory] = useState('22');
  const [ytPrivacy, setYtPrivacy] = useState<'public' | 'unlisted' | 'private'>('public');
  const [ytMadeForKids, setYtMadeForKids] = useState(false);

  const [igType, setIgType] = useState<'reel' | 'story' | 'post'>('reel');
  const [igShareToFeed, setIgShareToFeed] = useState(true);
  const [igFirstComment, setIgFirstComment] = useState('');

  const [ttAiGenerated, setTtAiGenerated] = useState(false);
  const [ttBranded, setTtBranded] = useState(false);

  const [fbType, setFbType] = useState<'reel' | 'post' | 'story'>('reel');
  const [fbFirstComment, setFbFirstComment] = useState('');

  const [liFirstComment, setLiFirstComment] = useState('');

  const [publishing, setPublishing] = useState(false);

  const selectedAsset = useMemo(() => {
    const fromList = assets.find((a) => a.id === selectedAssetId);
    if (fromList) return fromList;
    if (uploadedAssetCache && uploadedAssetCache.id === selectedAssetId) {
      return uploadedAssetCache;
    }
    return null;
  }, [assets, selectedAssetId, uploadedAssetCache]);

  const selectedServices = useMemo(() => {
    const set = new Set<string>();
    for (const ch of channels) {
      if (selectedChannelIds.includes(ch.buffer_channel_id)) {
        set.add(ch.service.toLowerCase());
      }
    }
    return set;
  }, [channels, selectedChannelIds]);

  const hasReadyOrPendingVideo =
    Boolean(selectedAsset?.buffer_asset_id) ||
    (sourceMode === 'file' && Boolean(localFile)) ||
    (sourceMode === 'url' && importUrl.trim().startsWith('https://'));

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const localTz =
    typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone
      : 'UTC';

  function handlePickFile(file: File | null) {
    if (!file) return;
    setComposerError(null);
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!ALLOWED_VIDEO_EXTENSIONS.has(ext) && !file.type.startsWith('video/')) {
      toast.error('Please choose an MP4, MOV, M4V, AVI, or WebM video file.');
      return;
    }
    if (file.size > 100 * 1024 * 1024) {
      toast.error('Direct file upload supports up to 100 MB. Use Import URL for larger videos.');
      return;
    }
    setLocalFile(file);
    setLocalPreviewUrl(URL.createObjectURL(file));
    setSelectedAssetId('');
    setUploadedAssetCache(null);
    setThumbOffsetMs(1000);
    const cleanName = file.name.replace(/\.[^.]+$/, '');
    if (!videoTitle) setVideoTitle(cleanName);
    if (!ytTitle) setYtTitle(cleanName.slice(0, 100));
  }

  function handleScrubThumbnail(ms: number) {
    setThumbOffsetMs(ms);
    if (videoPreviewRef.current && Number.isFinite(ms)) {
      videoPreviewRef.current.currentTime = ms / 1000;
    }
  }

  async function uploadCurrentSourceToBuffer(): Promise<BufferVideoAssetRow | null> {
    setComposerError(null);
    setUploading(true);
    setUploadProgress(null);

    try {
      let asset: BufferVideoAssetRow;
      if (sourceMode === 'file') {
        if (!localFile) {
          toast.error('Select a video file first.');
          return null;
        }
        setUploadProgress({ pct: 0, loadedBytes: 0, stage: 'uploading' });
        asset = await streamVideoFileUpload(
          localFile,
          {
            title: videoTitle.trim() || localFile.name.replace(/\.[^.]+$/, ''),
            thumbnailOffsetMs: thumbOffsetMs,
            durationSeconds: localDurationSec > 0 ? Math.round(localDurationSec) : undefined,
          },
          (pct, loadedBytes, stage) => {
            setUploadProgress({ pct, loadedBytes, stage });
          },
        );
      } else {
        const trimmedUrl = importUrl.trim();
        if (!trimmedUrl.startsWith('https://')) {
          const msg = 'Enter a public HTTPS video URL (MP4, MOV, M4V, AVI, or WebM).';
          setComposerError(msg);
          toast.error(msg);
          return null;
        }
        try {
          const h = new URL(trimmedUrl).hostname.toLowerCase().replace(/^www\./, '');
          if (WEBPAGE_HOSTS.some((dom) => h === dom || h.endsWith(`.${dom}`))) {
            const msg =
              'Watch-page links (YouTube/TikTok/Instagram/Vimeo) are HTML pages, not direct video files. Paste a direct .mp4/.mov/.m4v link or switch to "Upload File".';
            setComposerError(msg);
            toast.error(msg);
            return null;
          }
        } catch {
          const msg = 'Enter a valid HTTPS URL.';
          setComposerError(msg);
          toast.error(msg);
          return null;
        }
        const res = await fetch('/api/videos/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: trimmedUrl,
            title: videoTitle.trim() || undefined,
            thumbnail_offset_ms: thumbOffsetMs,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Video URL import to Buffer failed');
        asset = data.asset as BufferVideoAssetRow;
      }

      setUploadedAssetCache(asset);
      setSelectedAssetId(asset.id);
      setSourceMode('library');
      toast.success(
        asset.buffer_status === 'processing'
          ? 'Video sent to Buffer — processing in background.'
          : 'Video uploaded to Buffer and ready to publish!',
      );
      onUploaded();
      return asset;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setComposerError(msg);
      toast.error(msg);
      return null;
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  }

  function toggleChannel(channelId: string) {
    setSelectedChannelIds((prev) =>
      prev.includes(channelId)
        ? prev.filter((id) => id !== channelId)
        : [...prev, channelId],
    );
  }

  function toggleAllChannels() {
    if (selectedChannelIds.length === channels.length) {
      setSelectedChannelIds([]);
    } else {
      setSelectedChannelIds(channels.map((c) => c.buffer_channel_id));
    }
  }

  function injectGrowthLink(link: GrowthLink) {
    const snippet = `\n\nChat with us on WhatsApp: ${origin}/go/${link.slug}`;
    setCaption((prev) => (prev.trim() ? `${prev.trim()}${snippet}` : snippet.trim()));
  }

  function injectCoupon(coupon: PromoCoupon) {
    const discount =
      coupon.discount_type === 'percent'
        ? `${coupon.discount_value}% OFF`
        : `${formatCurrency(coupon.discount_value, coupon.currency)} OFF`;
    setCaption((prev) => `${prev} Use code ${coupon.code} for ${discount}!`);
  }

  function applyQuickPreset(daysAhead: number, hour: number) {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    d.setHours(hour, 0, 0, 0);
    setPublishMode('customScheduled');
    setScheduledLocal(toLocalDateTimeInput(d));
  }

  async function handlePublish(e: React.FormEvent) {
    e.preventDefault();
    setComposerError(null);

    if (selectedChannelIds.length === 0) {
      const msg = 'Select at least one target Buffer channel first.';
      setComposerError(msg);
      toast.error(msg);
      return;
    }

    let dueAtIso: string | undefined;
    if (publishMode === 'customScheduled') {
      const parsed = new Date(scheduledLocal);
      if (Number.isNaN(parsed.getTime())) {
        const msg = 'Pick a valid schedule date and time.';
        setComposerError(msg);
        toast.error(msg);
        return;
      }
      dueAtIso = parsed.toISOString();
    }

    // One-click convenience: if the user picked a local file or direct URL but hasn't
    // uploaded it to Buffer yet, upload it first and then immediately publish/schedule.
    let activeAsset = selectedAsset;
    if (!activeAsset?.buffer_asset_id) {
      if ((sourceMode === 'file' && localFile) || (sourceMode === 'url' && importUrl.trim())) {
        activeAsset = await uploadCurrentSourceToBuffer();
        if (!activeAsset?.buffer_asset_id) return;
      } else {
        const msg = 'Choose a video file, paste a direct HTTPS video URL, or pick one from Library first.';
        setComposerError(msg);
        toast.error(msg);
        return;
      }
    }

    setPublishing(true);
    try {
      const res = await fetch('/api/videos/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel_ids: selectedChannelIds,
          text: caption.trim(),
          mode: publishMode,
          due_at: dueAtIso,
          asset_id: activeAsset.id,
          buffer_asset_id: activeAsset.buffer_asset_id,
          thumbnail_offset_ms: thumbOffsetMs,
          video_title: videoTitle.trim() || activeAsset.title,
          metadata: {
            youtube: selectedServices.has('youtube')
              ? {
                  title:
                    ytTitle.trim() ||
                    videoTitle.trim() ||
                    activeAsset.title ||
                    'New Video',
                  type: ytType,
                  categoryId: ytCategory,
                  privacy: ytPrivacy,
                  madeForKids: ytMadeForKids,
                }
              : undefined,
            instagram: selectedServices.has('instagram')
              ? {
                  type: igType,
                  shouldShareToFeed: igShareToFeed,
                  firstComment:
                    igType !== 'story' ? igFirstComment.trim() || undefined : undefined,
                }
              : undefined,
            tiktok: selectedServices.has('tiktok')
              ? {
                  isAiGenerated: ttAiGenerated,
                  isBrandedContent: ttBranded,
                }
              : undefined,
            facebook: selectedServices.has('facebook')
              ? {
                  type: fbType,
                  firstComment:
                    fbType === 'post' ? fbFirstComment.trim() || undefined : undefined,
                }
              : undefined,
            linkedin: selectedServices.has('linkedin')
              ? {
                  firstComment: liFirstComment.trim() || undefined,
                }
              : undefined,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const perChannelErrors = Array.isArray(data.results)
          ? (data.results as Array<{ service?: string; ok?: boolean; error?: string }>)
              .filter((r) => !r.ok && r.error)
              .map((r) => `${r.service || 'channel'}: ${r.error}`)
              .join(' | ')
          : '';
        throw new Error(perChannelErrors || data.error || 'Could not publish video');
      }

      if (data.failed > 0 && data.succeeded > 0) {
        const failedDetails = Array.isArray(data.results)
          ? (data.results as Array<{ service?: string; ok?: boolean; error?: string }>)
              .filter((r) => !r.ok && r.error)
              .map((r) => `${r.service || 'channel'}: ${r.error}`)
              .join(' | ')
          : '';
        if (failedDetails) setComposerError(`Partial failure — ${failedDetails}`);
        toast.warning(
          `Sent to ${data.succeeded} channel(s), ${data.failed} failed.`,
        );
      } else {
        setComposerError(null);
        toast.success(
          publishMode === 'shareNow'
            ? `Video published to ${data.succeeded} channel(s)!`
            : publishMode === 'customScheduled'
              ? `Video scheduled for ${new Date(dueAtIso!).toLocaleString()} across ${data.succeeded} channel(s)!`
              : `Video added to Buffer queue for ${data.succeeded} channel(s)!`,
        );
      }
      setCaption('');
      onPublished();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Publishing failed';
      setComposerError(msg);
      toast.error(msg);
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="space-y-4">
      {composerError && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertDescription className="text-xs leading-relaxed">
            {composerError}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Column: Video Upload / Import / Library + Thumbnail Frame Picker */}
        <section className="surface-card flex flex-col gap-4 rounded-xl border border-border/90 bg-card p-5 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
                1. Video Asset
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Upload to Buffer (MP4, MOV, M4V, AVI, WebM) or reuse an uploaded clip
              </p>
            </div>
            {selectedAsset && (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="size-3" />
                Ready
              </span>
            )}
          </div>

          {/* Source mode switcher */}
          <div className="grid grid-cols-3 gap-1 rounded-lg border border-border/80 bg-muted/65 p-0.5">
            {(
              [
                { id: 'file', label: 'Upload File', icon: Upload },
                { id: 'url', label: 'Import URL', icon: Globe },
                { id: 'library', label: `Library (${assets.length})`, icon: FolderOpen },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSourceMode(item.id);
                    setComposerError(null);
                  }}
                  className={cn(
                    'flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-all',
                    sourceMode === item.id
                      ? 'bg-card text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="size-3.5" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          {sourceMode === 'file' && (
            <div className="space-y-3.5">
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/25 px-4 py-6 text-center transition-colors hover:border-primary/50 hover:bg-muted/45">
                <Upload className="size-5 text-muted-foreground" />
                <p className="mt-2 text-xs font-medium text-foreground">
                  {localFile ? localFile.name : 'Click to choose an MP4, MOV, M4V, AVI, or WebM video'}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {localFile
                    ? `${formatBytes(localFile.size)}${localDurationSec > 0 ? ` · ${formatDurationSeconds(localDurationSec)}` : ''}`
                    : 'Direct streaming upload to Buffer · Up to 100 MB'}
                </p>
                <input
                  type="file"
                  accept="video/mp4,video/quicktime,video/x-m4v,video/webm,video/x-msvideo,.mp4,.mov,.m4v,.avi,.webm"
                  className="sr-only"
                  onChange={(e) => handlePickFile(e.target.files?.[0] ?? null)}
                />
              </label>

              {localPreviewUrl && (
                <div className="space-y-2.5 rounded-xl border border-border/80 bg-muted/25 p-3">
                  <video
                    ref={videoPreviewRef}
                    src={localPreviewUrl}
                    controls
                    muted
                    playsInline
                    onLoadedMetadata={(e) => {
                      const dur = e.currentTarget.duration;
                      if (Number.isFinite(dur) && dur > 0) {
                        setLocalDurationSec(dur);
                      }
                    }}
                    className="max-h-56 w-full rounded-lg bg-black object-contain"
                  />
                  {localDurationSec > 0 && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-muted-foreground">
                          Cover Thumbnail Frame (Instagram / TikTok / Pinterest)
                        </span>
                        <span className="font-mono text-foreground tabular-nums">
                          {(thumbOffsetMs / 1000).toFixed(1)}s
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(1000, Math.floor(localDurationSec * 1000))}
                        step={250}
                        value={thumbOffsetMs}
                        onChange={(e) => handleScrubThumbnail(Number(e.target.value))}
                        className="w-full accent-primary"
                      />
                    </div>
                  )}
                </div>
              )}

              {uploadProgress && localFile && (
                <div className="space-y-1.5 rounded-lg border border-primary/25 bg-primary-soft/50 px-3 py-2.5">
                  <div className="flex items-center justify-between text-[11px] font-medium text-foreground">
                    <span>
                      {uploadProgress.stage === 'processing'
                        ? 'Buffer is processing video & thumbnail…'
                        : `Uploading ${formatBytes(uploadProgress.loadedBytes)} / ${formatBytes(localFile.size)}`}
                    </span>
                    <span className="font-mono tabular-nums">{uploadProgress.pct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-200"
                      style={{ width: `${uploadProgress.pct}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="video-asset-title" className="text-xs">
                  Internal Video Title
                </Label>
                <Input
                  id="video-asset-title"
                  value={videoTitle}
                  onChange={(e) => setVideoTitle(e.target.value)}
                  placeholder="e.g., Spring Product Launch Reel"
                />
              </div>

              <Button
                type="button"
                variant="outline"
                onClick={() => void uploadCurrentSourceToBuffer()}
                disabled={!canEdit || uploading || publishing || !localFile}
                className="w-full"
              >
                {uploading ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Upload className="size-4" />
                )}
                {uploading
                  ? uploadProgress?.stage === 'processing'
                    ? 'Processing in Buffer…'
                    : `Uploading (${uploadProgress?.pct ?? 0}%)…`
                  : 'Pre-Upload to Buffer Library'}
              </Button>
            </div>
          )}

          {sourceMode === 'url' && (
            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <Label htmlFor="video-import-url" className="text-xs">
                  Public HTTPS Video URL
                </Label>
                <Input
                  id="video-import-url"
                  type="url"
                  value={importUrl}
                  onChange={(e) => setImportUrl(e.target.value)}
                  placeholder="https://cdn.example.com/videos/launch-reel.mp4"
                  className="font-mono text-xs"
                />
                <p className="text-[11px] text-muted-foreground">
                  Must be a direct <span className="font-mono">.mp4</span>,{' '}
                  <span className="font-mono">.mov</span>,{' '}
                  <span className="font-mono">.m4v</span>,{' '}
                  <span className="font-mono">.avi</span>, or{' '}
                  <span className="font-mono">.webm</span> file link (not a YouTube/TikTok webpage URL). Requires{' '}
                  <span className="font-mono">assets:write</span> &amp;{' '}
                  <span className="font-mono">assets:read</span> scopes.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="video-url-title" className="text-xs">
                  Video Title
                </Label>
                <Input
                  id="video-url-title"
                  value={videoTitle}
                  onChange={(e) => setVideoTitle(e.target.value)}
                  placeholder="e.g., Customer Testimonial Clip"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="video-thumb-ms" className="text-xs">
                  Thumbnail Offset (ms — Instagram / TikTok / Pinterest)
                </Label>
                <Input
                  id="video-thumb-ms"
                  type="number"
                  min={0}
                  step={500}
                  value={thumbOffsetMs}
                  onChange={(e) => setThumbOffsetMs(Math.max(0, Number(e.target.value) || 0))}
                />
              </div>

              <Button
                type="button"
                variant="outline"
                onClick={() => void uploadCurrentSourceToBuffer()}
                disabled={!canEdit || uploading || publishing || !importUrl.trim()}
                className="w-full"
              >
                {uploading ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Globe className="size-4" />
                )}
                {uploading ? 'Importing into Buffer…' : 'Import Video URL to Buffer'}
              </Button>
            </div>
          )}

          {sourceMode === 'library' && (
            <div className="space-y-2.5">
              {assets.length === 0 && !selectedAsset ? (
                <div className="rounded-xl border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                  No uploaded Buffer videos yet. Upload a file or import a URL first.
                </div>
              ) : (
                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {(selectedAsset && !assets.some((a) => a.id === selectedAsset.id)
                    ? [selectedAsset, ...assets]
                    : assets
                  ).map((asset) => {
                    const active = asset.id === selectedAssetId;
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => {
                          setSelectedAssetId(asset.id);
                          setVideoTitle(asset.title);
                          setThumbOffsetMs(asset.thumbnail_offset_ms ?? 0);
                        }}
                        className={cn(
                          'flex w-full cursor-pointer items-center gap-3 rounded-lg border p-2.5 text-left transition-colors',
                          active
                            ? 'border-primary bg-primary-soft/65'
                            : 'border-border/80 bg-card hover:bg-muted/50',
                        )}
                      >
                        <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
                          {asset.thumbnail_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={asset.thumbnail_url}
                              alt={asset.title}
                              className="size-full object-cover"
                            />
                          ) : (
                            <Film className="size-4" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-foreground">
                            {asset.title}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground tabular-nums">
                            {asset.filename} · {formatBytes(asset.file_size_bytes)}
                            {asset.duration_seconds
                              ? ` · ${formatDurationSeconds(asset.duration_seconds)}`
                              : ''}
                          </p>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium capitalize',
                            asset.buffer_status === 'ready'
                              ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : asset.buffer_status === 'processing'
                                ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                                : 'bg-destructive/12 text-destructive',
                          )}
                        >
                          {asset.buffer_status}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {selectedAsset && (
            <div className="mt-auto rounded-lg border border-border/80 bg-muted/35 px-3 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-foreground">
                  Attached: {selectedAsset.title}
                </span>
                <span className="font-mono text-[10.5px] text-muted-foreground">
                  {selectedAsset.buffer_asset_id?.slice(0, 10)}…
                </span>
              </div>
            </div>
          )}
        </section>

        {/* Right Column: Target Channels, Caption, Platform Settings & Schedule */}
        <form
          onSubmit={handlePublish}
          className="surface-card flex flex-col gap-4 rounded-xl border border-border/90 bg-card p-5 lg:col-span-7"
        >
          <div>
            <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
              2. Distribute &amp; Schedule
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Pick one or more channels and publish immediately, queue, or schedule in one click
            </p>
          </div>

          {/* Target Channels */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs">Target Buffer Channels</Label>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {selectedChannelIds.length} selected
                </span>
                {channels.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleAllChannels}
                    className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                  >
                    {selectedChannelIds.length === channels.length ? 'Clear all' : 'Select all'}
                  </button>
                )}
              </div>
            </div>
            {channels.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                No channels synced from Buffer yet. Connect TikTok, Instagram, YouTube, Facebook, or LinkedIn in Buffer and click Sync.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {channels.map((ch) => {
                  const active = selectedChannelIds.includes(ch.buffer_channel_id);
                  const meta = getVideoServiceMeta(ch.service);
                  return (
                    <button
                      key={ch.buffer_channel_id}
                      type="button"
                      onClick={() => toggleChannel(ch.buffer_channel_id)}
                      className={cn(
                        'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors',
                        active
                          ? 'border-primary bg-primary-soft text-primary'
                          : 'border-border/90 bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                      )}
                    >
                      <span className={cn('size-2 rounded-full', meta.dot)} />
                      <span>{ch.display_name || ch.name}</span>
                      <span className="text-[10.5px] opacity-75">({meta.shortLabel})</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Caption + CTA Injection */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="video-caption" className="text-xs">
                Video Caption / Description
              </Label>
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {caption.length} chars
              </span>
            </div>
            <Textarea
              id="video-caption"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              rows={4}
              placeholder="Hook your viewers in line 1, add hashtags, and inject a tracked /go/ WhatsApp CTA below…"
            />

            {(links.length > 0 || coupons.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] text-muted-foreground">Inject CTA:</span>
                {links.slice(0, 4).map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => injectGrowthLink(l)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-primary/25 bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary-soft-2"
                  >
                    <Link2 className="size-3" /> /go/{l.slug}
                  </button>
                ))}
                {coupons.slice(0, 3).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => injectCoupon(c)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
                  >
                    <TicketPercent className="size-3" /> {c.code}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Dynamic Platform-Specific Settings */}
          {(selectedServices.has('youtube') ||
            selectedServices.has('instagram') ||
            selectedServices.has('tiktok') ||
            selectedServices.has('facebook') ||
            selectedServices.has('linkedin')) && (
            <div className="space-y-3 rounded-xl border border-border/80 bg-muted/25 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <SlidersHorizontal className="size-3.5 text-primary" />
                Platform-Specific Options
              </div>

              {selectedServices.has('youtube') && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1 sm:col-span-2">
                    <Label className="text-[11px]">YouTube Title (required, max 100 chars)</Label>
                    <Input
                      value={ytTitle}
                      maxLength={100}
                      onChange={(e) => setYtTitle(e.target.value)}
                      placeholder={videoTitle || 'Enter YouTube video title'}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">YouTube Format</Label>
                    <NativeSelect
                      value={ytType}
                      onChange={(e) =>
                        setYtType(e.target.value as 'short' | 'regularVideo')
                      }
                    >
                      <option value="short">YouTube Short</option>
                      <option value="regularVideo">Regular Video</option>
                    </NativeSelect>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Category &amp; Privacy</Label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <NativeSelect
                        value={ytCategory}
                        onChange={(e) => setYtCategory(e.target.value)}
                      >
                        {YOUTUBE_CATEGORIES.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </NativeSelect>
                      <NativeSelect
                        value={ytPrivacy}
                        onChange={(e) =>
                          setYtPrivacy(
                            e.target.value as 'public' | 'unlisted' | 'private',
                          )
                        }
                      >
                        <option value="public">Public</option>
                        <option value="unlisted">Unlisted</option>
                        <option value="private">Private</option>
                      </NativeSelect>
                    </div>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-border/70 bg-card px-3 py-2 sm:col-span-2">
                    <span className="text-xs text-foreground">Made for Kids</span>
                    <Switch checked={ytMadeForKids} onCheckedChange={setYtMadeForKids} />
                  </div>
                </div>
              )}

              {selectedServices.has('instagram') && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Instagram Format</Label>
                    <NativeSelect
                      value={igType}
                      onChange={(e) =>
                        setIgType(e.target.value as 'reel' | 'story' | 'post')
                      }
                    >
                      <option value="reel">Reel</option>
                      <option value="story">Story</option>
                      <option value="post">Feed Post</option>
                    </NativeSelect>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-border/70 bg-card px-3 py-2">
                    <span className="text-xs text-foreground">Share to Feed</span>
                    <Switch checked={igShareToFeed} onCheckedChange={setIgShareToFeed} />
                  </div>
                  {igType !== 'story' && (
                    <div className="space-y-1 sm:col-span-2">
                      <Label className="text-[11px]">Instagram First Comment</Label>
                      <Input
                        value={igFirstComment}
                        onChange={(e) => setIgFirstComment(e.target.value)}
                        placeholder="Optional hashtags or CTA comment"
                      />
                    </div>
                  )}
                </div>
              )}

              {selectedServices.has('tiktok') && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="flex items-center justify-between rounded-lg border border-border/70 bg-card px-3 py-2">
                    <span className="text-xs text-foreground">TikTok AI-Generated Label</span>
                    <Switch checked={ttAiGenerated} onCheckedChange={setTtAiGenerated} />
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-border/70 bg-card px-3 py-2">
                    <span className="text-xs text-foreground">TikTok Branded Content</span>
                    <Switch checked={ttBranded} onCheckedChange={setTtBranded} />
                  </div>
                </div>
              )}

              {selectedServices.has('facebook') && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Facebook Format</Label>
                    <NativeSelect
                      value={fbType}
                      onChange={(e) =>
                        setFbType(e.target.value as 'reel' | 'post' | 'story')
                      }
                    >
                      <option value="reel">Facebook Reel</option>
                      <option value="post">Feed Video</option>
                      <option value="story">Story</option>
                    </NativeSelect>
                  </div>
                  {fbType === 'post' && (
                    <div className="space-y-1">
                      <Label className="text-[11px]">Facebook First Comment</Label>
                      <Input
                        value={fbFirstComment}
                        onChange={(e) => setFbFirstComment(e.target.value)}
                        placeholder="Optional comment (Feed Video only)"
                      />
                    </div>
                  )}
                </div>
              )}

              {selectedServices.has('linkedin') && (
                <div className="space-y-1">
                  <Label className="text-[11px]">LinkedIn First Comment</Label>
                  <Input
                    value={liFirstComment}
                    onChange={(e) => setLiFirstComment(e.target.value)}
                    placeholder="Optional link or context in first comment"
                  />
                </div>
              )}
            </div>
          )}

          {/* Publish & Scheduling Controls */}
          <div className="space-y-3 rounded-xl border border-border/80 bg-muted/25 p-3.5">
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-border/80 bg-muted/70 p-0.5">
              {(
                [
                  { id: 'shareNow', label: 'Post Now', icon: Send },
                  { id: 'addToQueue', label: 'Next in Queue', icon: Clock },
                  { id: 'customScheduled', label: 'Schedule Date', icon: CalendarClock },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPublishMode(opt.id)}
                    className={cn(
                      'flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-all',
                      publishMode === opt.id
                        ? 'bg-card text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <Icon className="size-3.5" />
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {publishMode === 'customScheduled' && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="datetime-local"
                    value={scheduledLocal}
                    onChange={(e) => setScheduledLocal(e.target.value)}
                    className="max-w-xs tabular-nums"
                    required
                  />
                  <span className="text-[11px] text-muted-foreground">
                    Timezone: {localTz}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-muted-foreground">Quick pick:</span>
                  <button
                    type="button"
                    onClick={() => applyQuickPreset(1, 9)}
                    className="cursor-pointer rounded-md border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    Tomorrow 09:00
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickPreset(1, 18)}
                    className="cursor-pointer rounded-md border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    Tomorrow 18:00
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickPreset(3, 12)}
                    className="cursor-pointer rounded-md border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    +3 days 12:00
                  </button>
                </div>
              </div>
            )}
          </div>

          <Button
            type="submit"
            size="lg"
            disabled={
              !canEdit ||
              uploading ||
              publishing ||
              !hasReadyOrPendingVideo ||
              selectedChannelIds.length === 0
            }
            className="w-full"
          >
            {uploading || publishing ? (
              <Loader2 className="size-4 animate-spin" />
            ) : publishMode === 'shareNow' ? (
              <Send className="size-4" />
            ) : (
              <CalendarClock className="size-4" />
            )}
            {uploading
              ? uploadProgress?.stage === 'processing'
                ? 'Processing video in Buffer…'
                : `Uploading video (${uploadProgress?.pct ?? 0}%)…`
              : publishing
                ? 'Sending to Buffer…'
                : !selectedAsset?.buffer_asset_id && hasReadyOrPendingVideo
                  ? publishMode === 'shareNow'
                    ? `Upload & Publish Video Now (${selectedChannelIds.length} channel${selectedChannelIds.length === 1 ? '' : 's'})`
                    : publishMode === 'customScheduled'
                      ? `Upload & Schedule Video (${selectedChannelIds.length} channel${selectedChannelIds.length === 1 ? '' : 's'})`
                      : `Upload & Queue Video (${selectedChannelIds.length})`
                  : publishMode === 'shareNow'
                    ? `Publish Video Now (${selectedChannelIds.length} channel${selectedChannelIds.length === 1 ? '' : 's'})`
                    : publishMode === 'customScheduled'
                      ? `Schedule Video (${selectedChannelIds.length} channel${selectedChannelIds.length === 1 ? '' : 's'})`
                      : `Add Video to Buffer Queue (${selectedChannelIds.length})`}
          </Button>
        </form>
      </div>
    </div>
  );
}
