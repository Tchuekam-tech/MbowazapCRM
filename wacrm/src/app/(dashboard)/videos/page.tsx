'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  CalendarClock,
  Film,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Video,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import type { GrowthLink, PromoCoupon, VideoPerformanceReport } from '@/types/marketing';
import { formatCurrency } from '@/lib/currency';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Skeleton, SkeletonCard } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { VideoPerformanceTab } from '@/components/videos/video-performance-tab';
import { VideoComposerTab } from '@/components/videos/video-composer-tab';
import { VideoScheduleTab } from '@/components/videos/video-schedule-tab';
import { VideoLibraryTab } from '@/components/videos/video-library-tab';
import { formatCompactNumber } from '@/components/videos/video-platform-meta';

const VALID_TABS = new Set(['performance', 'compose', 'schedule', 'library']);

export default function VideoStudioPage() {
  return (
    <Suspense fallback={null}>
      <VideoStudioInner />
    </Suspense>
  );
}

function VideoStudioInner() {
  const t = useTranslations('VideoStudio');
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlTab = searchParams.get('tab');
  const activeTab = urlTab && VALID_TABS.has(urlTab) ? urlTab : 'performance';

  const setActiveTab = useCallback(
    (next: string) => {
      if (!VALID_TABS.has(next)) return;
      router.replace(`/videos?tab=${next}`, { scroll: false });
    },
    [router],
  );

  const { defaultCurrency } = useAuth();
  const canEdit = useCan('send-messages');
  const canAdmin = useCan('edit-settings');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [report, setReport] = useState<VideoPerformanceReport | null>(null);
  const [links, setLinks] = useState<GrowthLink[]>([]);
  const [coupons, setCoupons] = useState<PromoCoupon[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [preselectedAssetId, setPreselectedAssetId] = useState<string | null>(null);

  // Buffer onboarding / key rotation form state
  const [apiKey, setApiKey] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [keyDialogOpen, setKeyDialogOpen] = useState(false);

  const loadData = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch('/api/videos', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load Video Studio');
      setReport(data.report);
      setLinks(data.links ?? []);
      setCoupons(data.coupons ?? []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load Video Studio');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleConnectBuffer(e: React.FormEvent) {
    e.preventDefault();
    if (!apiKey.trim()) {
      toast.error('Paste your Buffer Personal API Key first.');
      return;
    }
    setConnecting(true);
    try {
      const res = await fetch('/api/marketing/buffer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: apiKey.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not connect Buffer');
      toast.success(
        `Buffer connected! Synced ${data.sync?.channelsSynced ?? 0} channel(s).`,
      );
      setApiKey('');
      setKeyDialogOpen(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Connection failed');
    } finally {
      setConnecting(false);
    }
  }

  async function handleSyncAll() {
    setSyncing(true);
    try {
      const res = await fetch('/api/videos/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Buffer sync failed');
      if (data.report) setReport(data.report);
      toast.success(
        `Synced ${data.sync?.videosSynced ?? 0} tracked video(s) from Buffer.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  }

  async function handleRefreshSinglePost(bufferPostId: string) {
    try {
      const res = await fetch('/api/videos/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ buffer_post_id: bufferPostId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not refresh metrics');
      if (data.report) setReport(data.report);
      toast.success(
        `Updated live metrics (${(data.single?.views ?? 0).toLocaleString()} views).`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Refresh failed');
    }
  }

  function handleScheduleAsset(assetId: string) {
    setPreselectedAssetId(assetId);
    setActiveTab('compose');
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        actions={
          report?.connected ? (
            <div className="flex flex-wrap items-center gap-2">
              {canAdmin && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setKeyDialogOpen(true)}
                >
                  <KeyRound className="size-3.5" />
                  API Key
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={!canEdit || syncing}
                onClick={() => void handleSyncAll()}
              >
                {syncing ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
                {t('syncMetrics')}
              </Button>
              {canEdit && (
                <Button size="sm" onClick={() => setActiveTab('compose')}>
                  <Plus className="size-3.5" />
                  {t('newVideo')}
                </Button>
              )}
            </div>
          ) : undefined
        }
      />

      {loadError && (
        <Alert variant="destructive">
          <AlertTitle>Could not load Video Studio</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{loadError}</span>
            <Button size="sm" variant="outline" onClick={() => void loadData()}>
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {loading ? (
        <div className="space-y-5">
          <div className="surface-card grid grid-cols-2 divide-border/70 overflow-hidden rounded-xl border border-border/90 bg-card sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="border-b border-border/60 p-4 lg:border-b-0">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="mt-2.5 h-6 w-16" />
                <Skeleton className="mt-2 h-3 w-28" />
              </div>
            ))}
          </div>
          <SkeletonCard className="h-72" />
        </div>
      ) : !report?.connected ? (
        /* Buffer API Onboarding */
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form
            onSubmit={handleConnectBuffer}
            className="surface-card space-y-4 rounded-xl border border-border/90 bg-card p-6 lg:col-span-6"
          >
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-primary-soft text-primary">
                <Video className="size-5" />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                  Connect Buffer for Video Publishing & Analytics
                </h2>
                <p className="text-xs text-muted-foreground">
                  Post, schedule, and measure video performance across all Buffer channels
                </p>
              </div>
            </div>

            <div className="space-y-1.5 rounded-lg border border-border/80 bg-muted/35 p-3.5 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground">Quick Setup:</p>
              <ol className="list-inside list-decimal space-y-1">
                <li>
                  Open Buffer <strong>Settings → API</strong> (<span className="font-mono">publish.buffer.com/settings/api</span>) and generate a Personal API Key.
                </li>
                <li>
                  Ensure your connected video channels (TikTok, Instagram, YouTube, Facebook, LinkedIn, X) are active in your Buffer workspace.
                </li>
                <li>
                  Paste your key below — encrypted at rest with AES-256-GCM and shared automatically with Marketing Studio.
                </li>
              </ol>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="video-buffer-key" className="text-xs">
                Buffer Personal API Key
              </Label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="video-buffer-key"
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Paste your Buffer API key…"
                  className="pl-9 font-mono text-xs"
                  required
                />
              </div>
              <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <ShieldCheck className="size-3.5 text-success" />
                Encrypted with AES-256-GCM. Never exposed to client browsers.
              </p>
            </div>

            <Button
              type="submit"
              size="lg"
              disabled={!canAdmin || connecting}
              className="w-full"
            >
              {connecting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Film className="size-4" />
              )}
              {canAdmin
                ? 'Connect Buffer & Launch Video Studio'
                : 'Admin Role Required to Connect Buffer'}
            </Button>
          </form>

          <div className="surface-card space-y-4 rounded-xl border border-border/90 bg-card p-6 lg:col-span-6">
            <h3 className="text-sm font-semibold text-foreground">
              Everything Included in Video Studio
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[
                {
                  title: 'Direct Upload & URL Ingest',
                  desc: 'Upload MP4, MOV, or M4V clips straight to Buffer (Tus) or import via HTTPS URL with interactive thumbnail frame scrubbing.',
                },
                {
                  title: 'Precision Video Scheduling',
                  desc: 'Publish immediately, add to Buffer queues, or schedule exact UTC timestamps across TikTok, IG Reels, YouTube Shorts & Facebook.',
                },
                {
                  title: 'Live Video Performance Tracking',
                  desc: 'Track views, impressions, likes, comments, shares, saves, watch time, completion rate, and daily performance trends.',
                },
                {
                  title: 'WhatsApp CTA Attribution',
                  desc: 'Drop MboWazap /go/ Growth Links and promo codes into every video description to measure real WhatsApp revenue.',
                },
              ].map((card) => (
                <div
                  key={card.title}
                  className="rounded-lg border border-border/80 bg-muted/25 p-3.5"
                >
                  <p className="text-xs font-semibold text-foreground">{card.title}</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {card.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        /* Connected Video Studio Workspace */
        <>
          {/* Unified 5-KPI Hairline Strip */}
          <div className="surface-card grid grid-cols-2 divide-border/70 overflow-hidden rounded-xl border border-border/90 bg-card sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
            <div className="border-b border-border/60 p-4 lg:border-b-0">
              <p className="text-xs font-medium text-muted-foreground">{t('kpiViews')}</p>
              <p className="mt-1.5 font-heading text-xl font-semibold tracking-[-0.02em] tabular-nums text-foreground">
                {formatCompactNumber(report.totals.totalViews)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                Avg {formatCompactNumber(report.totals.avgViewsPerVideo)} / video
              </p>
            </div>

            <div className="border-b border-border/60 p-4 lg:border-b-0">
              <p className="text-xs font-medium text-muted-foreground">{t('kpiEngagements')}</p>
              <p className="mt-1.5 font-heading text-xl font-semibold tracking-[-0.02em] tabular-nums text-foreground">
                {formatCompactNumber(report.totals.totalEngagements)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {formatCompactNumber(report.totals.totalReactions)} likes · {formatCompactNumber(report.totals.totalShares)} shares
              </p>
            </div>

            <div className="border-b border-border/60 p-4 lg:border-b-0">
              <p className="text-xs font-medium text-muted-foreground">{t('kpiEngRate')}</p>
              <p className="mt-1.5 font-heading text-xl font-semibold tracking-[-0.02em] tabular-nums text-foreground">
                {report.totals.avgEngagementRate}%
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {report.totals.publishedVideos} published video{report.totals.publishedVideos === 1 ? '' : 's'}
              </p>
            </div>

            <div className="border-b border-border/60 p-4 lg:border-b-0">
              <p className="text-xs font-medium text-muted-foreground">{t('kpiScheduled')}</p>
              <p className="mt-1.5 font-heading text-xl font-semibold tracking-[-0.02em] tabular-nums text-foreground">
                {report.totals.scheduledVideos}
              </p>
              <p className="mt-1 truncate text-[11px] text-muted-foreground tabular-nums">
                {report.totals.nextScheduledAt
                  ? `Next: ${new Date(report.totals.nextScheduledAt).toLocaleDateString()}`
                  : 'Queue open'}
              </p>
            </div>

            <div className="col-span-2 bg-primary-soft/55 p-4 sm:col-span-2 lg:col-span-1">
              <p className="text-xs font-medium text-muted-foreground">{t('kpiRevenue')}</p>
              <p className="mt-1.5 font-heading text-xl font-semibold tracking-[-0.02em] tabular-nums text-primary">
                {formatCurrency(report.totals.videoDrivenRevenue, defaultCurrency)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {report.totals.videoDrivenWaClicks.toLocaleString()} WA CTA clicks
              </p>
            </div>
          </div>

          <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
            <TabsList>
              <TabsTrigger value="performance">{t('tabs.performance')}</TabsTrigger>
              <TabsTrigger value="compose">{t('tabs.compose')}</TabsTrigger>
              <TabsTrigger value="schedule" className="gap-1.5">
                {t('tabs.schedule')}
                {report.totals.scheduledVideos > 0 && (
                  <span className="rounded bg-primary-soft px-1.5 py-px text-[10px] font-semibold text-primary tabular-nums">
                    {report.totals.scheduledVideos}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="library">{t('tabs.library')}</TabsTrigger>
            </TabsList>

            <TabsContent value="performance">
              <VideoPerformanceTab
                report={report}
                canEdit={canEdit}
                onRefreshSinglePost={handleRefreshSinglePost}
                onJumpToCompose={() => setActiveTab('compose')}
              />
            </TabsContent>

            <TabsContent value="compose">
              <VideoComposerTab
                channels={report.channels}
                assets={report.assets}
                links={links}
                coupons={coupons}
                preselectedAssetId={preselectedAssetId}
                canEdit={canEdit}
                onUploaded={() => void loadData()}
                onPublished={() => {
                  void loadData();
                  setActiveTab('schedule');
                }}
              />
            </TabsContent>

            <TabsContent value="schedule">
              <VideoScheduleTab
                scheduledQueue={report.scheduledQueue}
                canEdit={canEdit}
                onUpdated={() => void loadData()}
                onJumpToCompose={() => setActiveTab('compose')}
              />
            </TabsContent>

            <TabsContent value="library">
              <VideoLibraryTab
                publishedVideos={report.publishedVideos}
                scheduledQueue={report.scheduledQueue}
                assets={report.assets}
                canEdit={canEdit}
                onRefreshSinglePost={handleRefreshSinglePost}
                onScheduleAsset={handleScheduleAsset}
                onRefreshAll={() => void loadData()}
              />
            </TabsContent>
          </Tabs>

          {report.integration && !report.integration.insights_available && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/8 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
              <CalendarClock className="size-4 shrink-0" />
              <span>
                Your Buffer API key does not expose post insights (`insightsRead` scope). Video posting and scheduling work normally; enable insights scope on your Buffer Personal API key to unlock live view & engagement metrics.
              </span>
            </div>
          )}

          <Dialog open={keyDialogOpen} onOpenChange={setKeyDialogOpen}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Update Buffer Personal API Key</DialogTitle>
                <DialogDescription>
                  Buffer API keys keep the scopes selected at creation time. To upload and track videos, generate a new key at{' '}
                  <span className="font-mono">publish.buffer.com/settings/api</span> with{' '}
                  <span className="font-mono">assets:write</span>,{' '}
                  <span className="font-mono">assets:read</span>, and{' '}
                  <span className="font-mono">insightsRead</span> enabled.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleConnectBuffer} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="rotate-buffer-key" className="text-xs">
                    New Buffer Personal API Key
                  </Label>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="rotate-buffer-key"
                      type="password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="Paste your new Buffer API key…"
                      className="pl-9 font-mono text-xs"
                      required
                    />
                  </div>
                </div>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setKeyDialogOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={connecting}>
                    {connecting && <Loader2 className="size-4 animate-spin" />}
                    Save &amp; Re-sync
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
