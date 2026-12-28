'use client';

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  BarChart3,
  CalendarPlus,
  Eye,
  Film,
  Heart,
  Link2,
  Loader2,
  MessageCircle,
  RefreshCw,
  Search,
  Share2,
  Trash2,
} from 'lucide-react';
import type { BufferPostRow, BufferVideoAssetRow } from '@/types/marketing';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { EmptyState } from '@/components/ui/empty-state';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import {
  formatBytes,
  formatCompactNumber,
  formatDurationSeconds,
  formatPostFormatLabel,
  getVideoServiceMeta,
} from './video-platform-meta';

interface VideoLibraryTabProps {
  publishedVideos: BufferPostRow[];
  scheduledQueue: BufferPostRow[];
  assets: BufferVideoAssetRow[];
  canEdit: boolean;
  onRefreshSinglePost: (bufferPostId: string) => Promise<void>;
  onScheduleAsset: (assetId: string) => void;
  onRefreshAll: () => void;
}

export function VideoLibraryTab({
  publishedVideos,
  scheduledQueue,
  assets,
  canEdit,
  onRefreshSinglePost,
  onScheduleAsset,
  onRefreshAll,
}: VideoLibraryTabProps) {
  const [query, setQuery] = useState('');
  const [serviceFilter, setServiceFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'scheduled'>('all');
  const [sortBy, setSortBy] = useState<'views' | 'engagements' | 'rate' | 'newest'>('views');
  const [inspectVideo, setInspectVideo] = useState<BufferPostRow | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [checkingAssetId, setCheckingAssetId] = useState<string | null>(null);
  const [deletingAsset, setDeletingAsset] = useState<BufferVideoAssetRow | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const allVideos = useMemo(
    () => [...publishedVideos, ...scheduledQueue],
    [publishedVideos, scheduledQueue],
  );

  const availableServices = useMemo(
    () => [...new Set(allVideos.map((v) => v.service.toLowerCase()))].sort(),
    [allVideos],
  );

  const filteredVideos = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allVideos
      .filter((v) => {
        const isSched = v.status === 'scheduled' || v.status === 'buffer';
        if (statusFilter === 'published' && isSched) return false;
        if (statusFilter === 'scheduled' && !isSched) return false;
        if (serviceFilter !== 'all' && v.service.toLowerCase() !== serviceFilter) return false;
        if (q) {
          const hay = `${v.video_title || ''} ${v.text_content || ''} ${v.service} ${v.linked_growth_slug || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const viewsA = Math.max(Number(a.video_views ?? 0), Number(a.impressions ?? 0));
        const viewsB = Math.max(Number(b.video_views ?? 0), Number(b.impressions ?? 0));
        if (sortBy === 'views') return viewsB - viewsA;
        if (sortBy === 'engagements') return b.total_engagements - a.total_engagements;
        if (sortBy === 'rate') {
          const rA = viewsA > 0 ? a.total_engagements / viewsA : 0;
          const rB = viewsB > 0 ? b.total_engagements / viewsB : 0;
          return rB - rA;
        }
        return (b.sent_at || b.due_at || '').localeCompare(a.sent_at || a.due_at || '');
      });
  }, [allVideos, query, serviceFilter, statusFilter, sortBy]);

  async function handleRefreshPost(postId: string) {
    setRefreshingId(postId);
    try {
      await onRefreshSinglePost(postId);
    } finally {
      setRefreshingId(null);
    }
  }

  async function handlePollAsset(assetId: string) {
    setCheckingAssetId(assetId);
    try {
      const res = await fetch(`/api/videos/upload?assetId=${encodeURIComponent(assetId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not check status');
      toast.success(`Asset status: ${data.asset?.buffer_status ?? 'ready'}`);
      onRefreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Status check failed');
    } finally {
      setCheckingAssetId(null);
    }
  }

  async function handleDeleteAsset() {
    if (!deletingAsset) return;
    setDeletingBusy(true);
    try {
      const res = await fetch(
        `/api/videos/upload?id=${encodeURIComponent(deletingAsset.id)}`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error('Delete failed');
      toast.success('Video asset removed from library.');
      setDeletingAsset(null);
      onRefreshAll();
    } catch {
      toast.error('Could not delete asset');
    } finally {
      setDeletingBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Section 1: Tracked Video Posts */}
      <section className="surface-card rounded-xl border border-border/90 bg-card">
        <header className="flex flex-col gap-3 border-b border-border/80 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
              Tracked Videos ({filteredVideos.length})
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Inspect per-video metrics, engagement rates, and WhatsApp attribution
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-52">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter videos…"
                className="pl-8"
              />
            </div>
            <NativeSelect
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value)}
              className="w-32"
            >
              <option value="all">All Platforms</option>
              {availableServices.map((svc) => (
                <option key={svc} value={svc}>
                  {getVideoServiceMeta(svc).label}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'all' | 'published' | 'scheduled')
              }
              className="w-32"
            >
              <option value="all">All Statuses</option>
              <option value="published">Published</option>
              <option value="scheduled">Scheduled</option>
            </NativeSelect>
            <NativeSelect
              value={sortBy}
              onChange={(e) =>
                setSortBy(
                  e.target.value as 'views' | 'engagements' | 'rate' | 'newest',
                )
              }
              className="w-36"
            >
              <option value="views">Most Viewed</option>
              <option value="engagements">Most Engaged</option>
              <option value="rate">Highest Eng %</option>
              <option value="newest">Newest First</option>
            </NativeSelect>
          </div>
        </header>

        {filteredVideos.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={Film}
              title="No matching videos"
              description="Adjust your filters or publish a new video in the Compose tab."
            />
          </div>
        ) : (
          <div className="divide-y divide-border/70">
            {filteredVideos.map((v) => {
              const meta = getVideoServiceMeta(v.service);
              const fmt = formatPostFormatLabel(v.post_format);
              const isSched = v.status === 'scheduled' || v.status === 'buffer';
              const views = Math.max(Number(v.video_views ?? 0), Number(v.impressions ?? 0));
              const engRate =
                views > 0
                  ? Math.round((Number(v.total_engagements ?? 0) / views) * 10000) / 100
                  : 0;

              return (
                <div
                  key={v.buffer_post_id}
                  className="flex flex-col gap-3 px-5 py-3.5 transition-colors hover:bg-muted/30 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          'inline-flex items-center rounded-md border px-1.5 py-px text-[10.5px] font-medium',
                          meta.badge,
                        )}
                      >
                        {meta.label}
                      </span>
                      {fmt && (
                        <span className="rounded-md border border-border/80 bg-muted/70 px-1.5 py-px text-[10.5px] font-medium text-muted-foreground">
                          {fmt}
                        </span>
                      )}
                      <span
                        className={cn(
                          'rounded-md px-1.5 py-px text-[10.5px] font-medium',
                          isSched
                            ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                            : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
                        )}
                      >
                        {isSched ? 'Scheduled' : 'Published'}
                      </span>
                      {v.linked_growth_slug && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-primary/25 bg-primary-soft px-1.5 py-px text-[10.5px] font-medium text-primary">
                          <Link2 className="size-2.5" />
                          /go/{v.linked_growth_slug}
                        </span>
                      )}
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {isSched
                          ? v.due_at
                            ? `Due ${new Date(v.due_at).toLocaleString()}`
                            : 'Queued'
                          : v.sent_at
                            ? new Date(v.sent_at).toLocaleDateString()
                            : ''}
                      </span>
                    </div>

                    <p className="line-clamp-1 text-[13px] font-medium text-foreground">
                      {v.video_title || v.text_content || 'Untitled video'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
                    {!isSched && (
                      <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
                        <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                          <Eye className="size-3.5 text-primary" />
                          {formatCompactNumber(views)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Heart className="size-3.5" />
                          {formatCompactNumber(v.reactions)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MessageCircle className="size-3.5" />
                          {formatCompactNumber(v.comments)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Share2 className="size-3.5" />
                          {formatCompactNumber(v.shares)}
                        </span>
                        <span className="rounded-md border border-border/80 bg-muted/60 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                          {engRate}%
                        </span>
                      </div>
                    )}

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setInspectVideo(v)}
                    >
                      <BarChart3 className="size-3.5" />
                      Metrics
                    </Button>

                    {canEdit && !isSched && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={refreshingId === v.buffer_post_id}
                        onClick={() => void handleRefreshPost(v.buffer_post_id)}
                        title="Refresh live Buffer metrics"
                        aria-label="Refresh live Buffer metrics"
                      >
                        {refreshingId === v.buffer_post_id ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="size-3.5" />
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Uploaded Reusable Buffer Video Assets */}
      <section className="surface-card rounded-xl border border-border/90 bg-card">
        <header className="border-b border-border/80 px-5 py-4">
          <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
            Uploaded Buffer Video Assets ({assets.length})
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Reusable media assets hosted in Buffer — schedule the same clip across additional channels anytime
          </p>
        </header>

        {assets.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            No uploaded Buffer video assets yet. Upload a clip in Compose & Schedule.
          </div>
        ) : (
          <div className="divide-y divide-border/70">
            {assets.map((asset) => (
              <div
                key={asset.id}
                className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-muted/50 text-muted-foreground">
                    <Film className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-[13px] font-medium text-foreground">
                        {asset.title}
                      </p>
                      <span
                        className={cn(
                          'rounded-md px-1.5 py-px text-[10.5px] font-medium capitalize',
                          asset.buffer_status === 'ready'
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : asset.buffer_status === 'processing'
                              ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                              : 'bg-destructive/12 text-destructive',
                        )}
                      >
                        {asset.buffer_status}
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-muted-foreground tabular-nums">
                      {asset.filename} · {formatBytes(asset.file_size_bytes)}
                      {asset.duration_seconds
                        ? ` · ${formatDurationSeconds(asset.duration_seconds)}`
                        : ''}
                      {asset.buffer_asset_id ? ` · ID ${asset.buffer_asset_id}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {asset.buffer_status === 'processing' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={checkingAssetId === asset.id}
                      onClick={() => void handlePollAsset(asset.id)}
                    >
                      {checkingAssetId === asset.id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="size-3.5" />
                      )}
                      Check Status
                    </Button>
                  )}
                  {canEdit && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onScheduleAsset(asset.id)}
                      >
                        <CalendarPlus className="size-3.5" />
                        Schedule
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        onClick={() => setDeletingAsset(asset)}
                        className="text-muted-foreground hover:text-destructive"
                        aria-label="Remove video asset"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Per-Video Detailed Metrics Modal */}
      <Dialog
        open={inspectVideo !== null}
        onOpenChange={(o) => !o && setInspectVideo(null)}
      >
        <DialogContent className="sm:max-w-lg">
          {inspectVideo && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <span>{inspectVideo.video_title || 'Video Performance Breakdown'}</span>
                </DialogTitle>
                <DialogDescription>
                  {getVideoServiceMeta(inspectVideo.service).label} ·{' '}
                  {inspectVideo.sent_at
                    ? `Published ${new Date(inspectVideo.sent_at).toLocaleString()}`
                    : inspectVideo.due_at
                      ? `Scheduled for ${new Date(inspectVideo.due_at).toLocaleString()}`
                      : 'Buffered'}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                {inspectVideo.text_content && (
                  <p className="rounded-lg border border-border/80 bg-muted/35 p-3 text-xs leading-relaxed text-foreground">
                    {inspectVideo.text_content}
                  </p>
                )}

                <div className="grid grid-cols-3 gap-2">
                  {[
                    {
                      label: 'Views',
                      val: Math.max(
                        Number(inspectVideo.video_views ?? 0),
                        Number(inspectVideo.impressions ?? 0),
                      ).toLocaleString(),
                    },
                    { label: 'Impressions', val: inspectVideo.impressions.toLocaleString() },
                    { label: 'Reach', val: inspectVideo.reach.toLocaleString() },
                    { label: 'Likes', val: inspectVideo.reactions.toLocaleString() },
                    { label: 'Comments', val: inspectVideo.comments.toLocaleString() },
                    { label: 'Shares', val: inspectVideo.shares.toLocaleString() },
                    { label: 'Saves', val: Number(inspectVideo.saves ?? 0).toLocaleString() },
                    { label: 'Clicks', val: inspectVideo.clicks.toLocaleString() },
                    {
                      label: 'Watch Time',
                      val: formatDurationSeconds(inspectVideo.watch_time_seconds),
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-lg border border-border/80 bg-card p-2.5"
                    >
                      <p className="text-[11px] text-muted-foreground">{item.label}</p>
                      <p className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                        {item.val}
                      </p>
                    </div>
                  ))}
                </div>

                {Array.isArray(inspectVideo.metrics_raw) &&
                  inspectVideo.metrics_raw.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Raw Buffer Metrics
                      </p>
                      <div className="max-h-40 divide-y divide-border/70 overflow-y-auto rounded-lg border border-border/80 bg-muted/20">
                        {inspectVideo.metrics_raw.map((m, i) => (
                          <div
                            key={`${m.type}-${i}`}
                            className="flex items-center justify-between px-3 py-1.5 text-xs"
                          >
                            <span className="text-muted-foreground">
                              {m.name || m.type}
                            </span>
                            <span className="font-mono font-medium text-foreground tabular-nums">
                              {m.value.toLocaleString()}
                              {m.unit === 'percentage' ? '%' : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deletingAsset !== null}
        onOpenChange={(o) => !o && setDeletingAsset(null)}
        title="Remove video asset from library?"
        description="Removes this asset entry from MboWazap CRM. Any videos already scheduled or published in Buffer remain untouched."
        confirmLabel="Remove Asset"
        variant="destructive"
        loading={deletingBusy}
        onConfirm={() => void handleDeleteAsset()}
      />
    </div>
  );
}
