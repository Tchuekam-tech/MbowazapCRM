'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Eye,
  Film,
  Heart,
  Link2,
  Loader2,
  MessageCircle,
  RefreshCw,
  Share2,
  TrendingUp,
} from 'lucide-react';
import type { BufferPostRow, VideoPerformanceReport, VideoTrendPoint } from '@/types/marketing';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { cn } from '@/lib/utils';
import {
  formatCompactNumber,
  formatDurationSeconds,
  formatPostFormatLabel,
  getVideoServiceMeta,
} from './video-platform-meta';

interface VideoPerformanceTabProps {
  report: VideoPerformanceReport;
  canEdit: boolean;
  onRefreshSinglePost: (bufferPostId: string) => Promise<void>;
  onJumpToCompose: () => void;
}

const VB_W = 760;
const VB_H = 230;
const PAD = { top: 16, right: 16, bottom: 28, left: 44 };

function niceCeil(max: number): number {
  if (max <= 0) return 4;
  const pow = Math.pow(10, Math.floor(Math.log10(max)));
  const norm = max / pow;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return nice * pow;
}

function shortDay(isoDay: string): string {
  const parts = isoDay.split('-').map(Number);
  if (parts.length !== 3) return isoDay;
  const d = new Date(parts[0]!, parts[1]! - 1, parts[2]!);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function VideoPerformanceTab({
  report,
  canEdit,
  onRefreshSinglePost,
  onJumpToCompose,
}: VideoPerformanceTabProps) {
  const [chartLens, setChartLens] = useState<'views' | 'engagements'>('views');
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  async function handleRefreshPost(postId: string) {
    setRefreshingId(postId);
    try {
      await onRefreshSinglePost(postId);
    } finally {
      setRefreshingId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Row 1: Performance Trend Chart + Platform Comparison */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="surface-card flex flex-col rounded-xl border border-border/90 bg-card lg:col-span-7">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-5 py-4">
            <div>
              <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
                Video Performance Trend
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Daily tracked views, impressions, and audience engagements from Buffer
              </p>
            </div>
            <div className="flex items-center gap-0.5 rounded-lg border border-border/80 bg-muted/65 p-0.5">
              {(
                [
                  { id: 'views', label: 'Views' },
                  { id: 'engagements', label: 'Engagements' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setChartLens(opt.id)}
                  className={cn(
                    'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-all',
                    chartLens === opt.id
                      ? 'bg-card text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </header>

          <div className="flex-1 p-5">
            {report.trendSeries.length === 0 ? (
              <EmptyState
                icon={TrendingUp}
                title="No video performance history yet"
                description="Publish or sync your first video through Buffer to track daily views and engagement velocity."
                action={
                  canEdit ? (
                    <Button size="sm" onClick={onJumpToCompose}>
                      Schedule First Video
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <VideoTrendSvg data={report.trendSeries} lens={chartLens} />
            )}
          </div>

          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border/80 px-5 py-3 text-xs text-muted-foreground">
            <div className="flex items-center gap-4">
              <span className="flex items-center gap-1.5">
                <span className="inline-block size-1.5 rounded-full bg-primary" />
                {chartLens === 'views' ? 'Video Views' : 'Total Engagements'}
              </span>
              {chartLens === 'views' && (
                <span className="flex items-center gap-1.5">
                  <span className="inline-block size-1.5 rounded-full bg-muted-foreground" />
                  Impressions
                </span>
              )}
            </div>
            <span className="tabular-nums">
              Watch time: {formatDurationSeconds(report.totals.totalWatchTimeSeconds)}
              {report.totals.avgCompletionRate > 0
                ? ` · Avg completion ${report.totals.avgCompletionRate}%`
                : ''}
            </span>
          </footer>
        </section>

        {/* Platform Performance Breakdown */}
        <section className="surface-card flex flex-col rounded-xl border border-border/90 bg-card lg:col-span-5">
          <header className="border-b border-border/80 px-5 py-4">
            <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
              Performance by Platform
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Compare reach, views, and engagement rate across social networks
            </p>
          </header>

          <div className="flex-1 divide-y divide-border/70 px-5">
            {report.platformBreakdown.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted-foreground">
                No platform video metrics synced yet.
              </div>
            ) : (
              report.platformBreakdown.map((plat) => {
                const meta = getVideoServiceMeta(plat.service);
                const maxViews = Math.max(
                  1,
                  ...report.platformBreakdown.map((p) => p.totalViews),
                );
                const barPct = Math.round((plat.totalViews / maxViews) * 100);

                return (
                  <div key={plat.service} className="space-y-2 py-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium',
                            meta.badge,
                          )}
                        >
                          {meta.label}
                        </span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {plat.videoCount} live
                          {plat.scheduledCount > 0
                            ? ` · ${plat.scheduledCount} queued`
                            : ''}
                        </span>
                      </div>
                      <span className="text-xs font-semibold text-foreground tabular-nums">
                        {formatCompactNumber(plat.totalViews)} views
                      </span>
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${Math.max(4, barPct)}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                      <span>Avg {formatCompactNumber(plat.avgViewsPerVideo)} / video</span>
                      <span>
                        {formatCompactNumber(plat.totalEngagements)} eng · {plat.engagementRate}% rate
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Row 2: Top Performing Videos Leaderboard */}
      <section className="surface-card rounded-xl border border-border/90 bg-card">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-5 py-4">
          <div>
            <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
              Top Performing Videos
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Ranked by views and total engagement across all connected Buffer channels
            </p>
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">
            {report.topVideos.length} of {report.totals.publishedVideos} published
          </span>
        </header>

        {report.topVideos.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={Film}
              title="No published videos tracked yet"
              description="Once a video publishes via Buffer, views, likes, comments, shares, and saves appear here automatically."
              action={
                canEdit ? (
                  <Button size="sm" onClick={onJumpToCompose}>
                    Post a Video
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="divide-y divide-border/70">
            {report.topVideos.map((video, idx) => (
              <TopVideoRow
                key={video.buffer_post_id}
                rank={idx + 1}
                video={video}
                canEdit={canEdit}
                refreshing={refreshingId === video.buffer_post_id}
                onRefresh={() => void handleRefreshPost(video.buffer_post_id)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function TopVideoRow({
  rank,
  video,
  canEdit,
  refreshing,
  onRefresh,
}: {
  rank: number;
  video: BufferPostRow;
  canEdit: boolean;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const meta = getVideoServiceMeta(video.service);
  const formatLabel = formatPostFormatLabel(video.post_format);
  const views = Math.max(Number(video.video_views ?? 0), Number(video.impressions ?? 0));
  const engRate =
    views > 0
      ? Math.round((Number(video.total_engagements ?? 0) / views) * 10000) / 100
      : 0;

  return (
    <div className="flex flex-col gap-3 px-5 py-3.5 transition-colors hover:bg-muted/35 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-border/80 bg-muted/60 font-mono text-[11px] font-semibold text-muted-foreground tabular-nums">
          {rank}
        </span>

        {video.thumbnail_url ? (
          <img
            src={video.thumbnail_url}
            alt={video.video_title || 'Video thumbnail'}
            className="size-11 shrink-0 rounded-lg border border-border/80 object-cover"
          />
        ) : (
          <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-muted/50 text-muted-foreground">
            <Film className="size-4.5" />
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                'inline-flex items-center rounded-md border px-1.5 py-px text-[10.5px] font-medium',
                meta.badge,
              )}
            >
              {meta.label}
            </span>
            {formatLabel && (
              <span className="rounded-md border border-border/80 bg-muted/70 px-1.5 py-px text-[10.5px] font-medium text-muted-foreground">
                {formatLabel}
              </span>
            )}
            {video.linked_growth_slug && (
              <span className="inline-flex items-center gap-1 rounded-md border border-primary/25 bg-primary-soft px-1.5 py-px text-[10.5px] font-medium text-primary">
                <Link2 className="size-2.5" />
                /go/{video.linked_growth_slug}
              </span>
            )}
            {video.sent_at && (
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {new Date(video.sent_at).toLocaleDateString()}
              </span>
            )}
          </div>
          <p className="mt-1 line-clamp-1 text-[13px] font-medium text-foreground">
            {video.video_title || video.text_content || 'Untitled video post'}
          </p>
          {video.video_title && video.text_content && (
            <p className="line-clamp-1 text-xs text-muted-foreground">
              {video.text_content}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 sm:shrink-0">
        <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1 font-semibold text-foreground" title="Views">
            <Eye className="size-3.5 text-primary" />
            {formatCompactNumber(views)}
          </span>
          <span className="inline-flex items-center gap-1" title="Likes / Reactions">
            <Heart className="size-3.5" />
            {formatCompactNumber(video.reactions)}
          </span>
          <span className="inline-flex items-center gap-1" title="Comments">
            <MessageCircle className="size-3.5" />
            {formatCompactNumber(video.comments)}
          </span>
          <span className="inline-flex items-center gap-1" title="Shares">
            <Share2 className="size-3.5" />
            {formatCompactNumber(video.shares)}
          </span>
          {Number(video.saves ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1" title="Saves">
              <Bookmark className="size-3.5" />
              {formatCompactNumber(video.saves ?? 0)}
            </span>
          )}
          <span className="rounded-md border border-border/80 bg-muted/60 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
            {engRate}%
          </span>
        </div>

        {canEdit && (
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={onRefresh}
            disabled={refreshing}
            title="Refresh live metrics from Buffer"
            aria-label="Refresh live metrics"
          >
            {refreshing ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
          </Button>
        )}
      </div>
    </div>
  );
}

function VideoTrendSvg({
  data,
  lens,
}: {
  data: VideoTrendPoint[];
  lens: 'views' | 'engagements';
}) {
  const [hover, setHover] = useState<{ idx: number; leftPx: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const { maxY, ticks } = useMemo(() => {
    const max = data.reduce(
      (m, pt) =>
        lens === 'views'
          ? Math.max(m, pt.views, pt.impressions)
          : Math.max(m, pt.engagements),
      0,
    );
    const ceil = niceCeil(max);
    return {
      maxY: ceil,
      ticks: Array.from(new Set([0, ceil / 4, ceil / 2, (3 * ceil) / 4, ceil].map(Math.round))),
    };
  }, [data, lens]);

  const chartW = VB_W - PAD.left - PAD.right;
  const chartH = VB_H - PAD.top - PAD.bottom;
  const baselineY = PAD.top + chartH;
  const stepX = data.length > 1 ? chartW / (data.length - 1) : 0;
  const xFor = (i: number) =>
    data.length === 1 ? PAD.left + chartW / 2 : PAD.left + i * stepX;
  const yFor = (v: number) =>
    maxY === 0 ? baselineY : PAD.top + chartH - (v / maxY) * chartH;

  const primaryVal = (p: VideoTrendPoint) =>
    lens === 'views' ? p.views : p.engagements;

  const primaryPath = data
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${xFor(i)},${yFor(primaryVal(p))}`)
    .join(' ');
  const primaryArea =
    data.length > 1
      ? `${primaryPath} L${xFor(data.length - 1)},${baselineY} L${xFor(0)},${baselineY} Z`
      : '';
  const secondaryPath =
    lens === 'views'
      ? data.map((p, i) => `${i === 0 ? 'M' : 'L'}${xFor(i)},${yFor(p.impressions)}`).join(' ')
      : '';

  useEffect(() => {
    const svg = svgRef.current;
    const wrap = wrapRef.current;
    if (!svg || !wrap) return;

    const onMove = (e: MouseEvent) => {
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const local = pt.matrixTransform(ctm.inverse());
      if (local.x < PAD.left - 8 || local.x > VB_W - PAD.right + 8) {
        setHover(null);
        return;
      }
      const idx =
        data.length <= 1
          ? 0
          : Math.max(
              0,
              Math.min(data.length - 1, Math.round((local.x - PAD.left) / stepX)),
            );
      const dp = svg.createSVGPoint();
      dp.x = xFor(idx);
      dp.y = 0;
      const screen = dp.matrixTransform(ctm);
      setHover({ idx, leftPx: screen.x - wrap.getBoundingClientRect().left });
    };
    const onLeave = () => setHover(null);
    svg.addEventListener('mousemove', onMove);
    svg.addEventListener('mouseleave', onLeave);
    return () => {
      svg.removeEventListener('mousemove', onMove);
      svg.removeEventListener('mouseleave', onLeave);
    };
  }, [data, stepX]);

  const hovered = hover !== null ? data[hover.idx] : null;
  const stride = Math.max(1, Math.ceil(data.length / 6));

  return (
    <div ref={wrapRef} className="relative w-full">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="h-[230px] w-full"
        role="img"
        aria-label="Video performance trend chart"
      >
        {ticks.map((tick) => {
          const y = yFor(tick);
          return (
            <g key={tick}>
              <line
                x1={PAD.left}
                x2={VB_W - PAD.right}
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeOpacity={0.7}
                strokeDasharray={tick === 0 ? undefined : '2 3'}
              />
              <text
                x={PAD.left - 8}
                y={y}
                textAnchor="end"
                dominantBaseline="middle"
                className="fill-muted-foreground text-[10px] tabular-nums"
              >
                {formatCompactNumber(tick)}
              </text>
            </g>
          );
        })}

        {data.map((p, i) =>
          i % stride === 0 ? (
            <text
              key={p.date}
              x={xFor(i)}
              y={VB_H - 8}
              textAnchor="middle"
              className="fill-muted-foreground text-[10px]"
            >
              {shortDay(p.date)}
            </text>
          ) : null,
        )}

        {primaryArea && (
          <path d={primaryArea} fill="var(--primary)" fillOpacity={0.06} />
        )}
        {secondaryPath && (
          <path
            d={secondaryPath}
            fill="none"
            stroke="var(--muted-foreground)"
            strokeOpacity={0.5}
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {data.length > 1 ? (
          <path
            d={primaryPath}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : (
          <circle
            cx={xFor(0)}
            cy={yFor(primaryVal(data[0]!))}
            r={4.5}
            fill="var(--primary)"
          />
        )}

        {hover !== null && hovered && (
          <g pointerEvents="none">
            <line
              x1={xFor(hover.idx)}
              x2={xFor(hover.idx)}
              y1={PAD.top}
              y2={baselineY}
              stroke="var(--border)"
              strokeWidth={1}
            />
            <circle
              cx={xFor(hover.idx)}
              cy={yFor(primaryVal(hovered))}
              r={3.5}
              fill="var(--card)"
              stroke="var(--primary)"
              strokeWidth={2}
            />
          </g>
        )}
      </svg>

      {hovered && hover !== null && (
        <div
          className="surface-elevated pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg border border-border bg-popover px-3 py-2 text-[11px]"
          style={{ left: `${hover.leftPx}px` }}
        >
          <p className="font-semibold text-popover-foreground">
            {shortDay(hovered.date)}
          </p>
          <div className="mt-1 space-y-0.5 tabular-nums">
            <p className="font-medium text-primary">
              Views: {hovered.views.toLocaleString()}
            </p>
            <p className="text-muted-foreground">
              Impressions: {hovered.impressions.toLocaleString()}
            </p>
            <p className="text-muted-foreground">
              Engagements: {hovered.engagements.toLocaleString()}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
