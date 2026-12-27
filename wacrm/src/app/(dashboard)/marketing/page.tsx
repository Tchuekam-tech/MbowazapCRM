'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { useTranslations } from 'next-intl';
import { Globe } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { Skeleton, SkeletonCard } from '@/components/ui/skeleton';
import type {
  AbCampaign,
  ContactLeadScore,
  DigitalPresenceReport,
  DripSequence,
  GrowthLink,
  MarketingAnalyticsSnapshot,
  MarketingSegment,
  PromoCoupon,
  Tag,
} from '@/types';
import { GrowthLinksTab } from '@/components/marketing/growth-links-tab';
import { LeadSegmentsTab } from '@/components/marketing/lead-segments-tab';
import { DripSequencesTab } from '@/components/marketing/drip-sequences-tab';
import { AbCampaignsTab } from '@/components/marketing/ab-campaigns-tab';
import {
  RoiCouponsTab,
  type SystemHealthSnapshot,
} from '@/components/marketing/roi-coupons-tab';
import { OmnichannelPresenceTab } from '@/components/marketing/omnichannel-presence-tab';
import { formatCurrency } from '@/lib/currency';

const VALID_TABS = new Set(['links', 'leads', 'drips', 'campaigns', 'roi', 'presence']);

export default function MarketingStudioPage() {
  return (
    <Suspense fallback={null}>
      <MarketingStudioInner />
    </Suspense>
  );
}

function MarketingStudioInner() {
  const t = useTranslations('Marketing');
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlTab = searchParams.get('tab');
  const activeTab = urlTab && VALID_TABS.has(urlTab) ? urlTab : 'links';
  const setActiveTab = useCallback(
    (next: string) => {
      if (!VALID_TABS.has(next)) return;
      router.replace(`/marketing?tab=${next}`, { scroll: false });
    },
    [router],
  );

  const { defaultCurrency } = useAuth();
  const canEdit = useCan('send-messages');
  const canAdmin = useCan('edit-settings');

  const [loading, setLoading] = useState(true);
  const [links, setLinks] = useState<GrowthLink[]>([]);
  const [leads, setLeads] = useState<ContactLeadScore[]>([]);
  const [segments, setSegments] = useState<MarketingSegment[]>([]);
  const [sequences, setSequences] = useState<DripSequence[]>([]);
  const [campaigns, setCampaigns] = useState<AbCampaign[]>([]);
  const [coupons, setCoupons] = useState<PromoCoupon[]>([]);
  const [analytics, setAnalytics] = useState<MarketingAnalyticsSnapshot | null>(null);
  const [presence, setPresence] = useState<DigitalPresenceReport | null>(null);
  const [systemHealth, setSystemHealth] = useState<SystemHealthSnapshot | null>(null);
  const [tags, setTags] = useState<Tag[]>([]);

  const loadHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/system/status');
      if (res.ok) setSystemHealth(await res.json());
    } catch {
      // Non-fatal
    }
  }, []);

  const loadAll = useCallback(async () => {
    const supabase = createClient();
    const [
      linksRes,
      leadsRes,
      segmentsRes,
      seqRes,
      campRes,
      couponsRes,
      analyticsRes,
      presenceRes,
      tagsRes,
    ] = await Promise.all([
      fetch('/api/marketing/links').then((r) => (r.ok ? r.json() : { links: [] })).catch(() => ({ links: [] })),
      fetch('/api/marketing/leads').then((r) => (r.ok ? r.json() : { leads: [] })).catch(() => ({ leads: [] })),
      fetch('/api/marketing/segments').then((r) => (r.ok ? r.json() : { segments: [] })).catch(() => ({ segments: [] })),
      fetch('/api/marketing/sequences').then((r) => (r.ok ? r.json() : { sequences: [] })).catch(() => ({ sequences: [] })),
      fetch('/api/marketing/campaigns').then((r) => (r.ok ? r.json() : { campaigns: [] })).catch(() => ({ campaigns: [] })),
      fetch('/api/marketing/coupons').then((r) => (r.ok ? r.json() : { coupons: [] })).catch(() => ({ coupons: [] })),
      fetch('/api/marketing/analytics').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/marketing/buffer').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      supabase.from('tags').select('*').order('name'),
    ]);

    setLinks(linksRes.links ?? []);
    setLeads(leadsRes.leads ?? []);
    setSegments(segmentsRes.segments ?? []);
    setSequences(seqRes.sequences ?? []);
    setCampaigns(campRes.campaigns ?? []);
    setCoupons(couponsRes.coupons ?? []);
    setAnalytics(analyticsRes);
    setPresence(presenceRes);
    setTags((tagsRes.data ?? []) as Tag[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadAll();
    void loadHealth();
  }, [loadAll, loadHealth]);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        actions={
          presence?.connected ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveTab('presence')}
            >
              <Globe className="size-3.5 text-primary" />
              <span className="tabular-nums">
                Presence {presence.presenceScore}/100 · {presence.totals.connectedChannels} channels
              </span>
            </Button>
          ) : undefined
        }
      />

      {/* Unified Marketing KPI Strip */}
      <div className="surface-card grid grid-cols-2 divide-border/70 overflow-hidden rounded-xl border border-border/90 bg-card sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
        {loading ? (
          Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="border-b border-border/60 p-4 lg:border-b-0">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="mt-2.5 h-6 w-16" />
              <Skeleton className="mt-2 h-3 w-24" />
            </div>
          ))
        ) : (
          <>
            <div className="border-b border-border/60 p-4 lg:border-b-0">
              <p className="text-xs font-medium text-muted-foreground">{t('kpiLinks')}</p>
              <p className="mt-1.5 font-heading text-xl font-semibold tracking-[-0.02em] tabular-nums text-foreground">
                {analytics?.funnel.clicks.toLocaleString() ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {links.length} tracked links
              </p>
            </div>
            <div className="border-b border-border/60 p-4 lg:border-b-0">
              <p className="text-xs font-medium text-muted-foreground">{t('kpiHotLeads')}</p>
              <p className="mt-1.5 font-heading text-xl font-semibold tracking-[-0.02em] tabular-nums text-warning">
                {analytics?.summary.hotLeadCount ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                Avg score {analytics?.summary.avgLeadScore ?? 0}/100
              </p>
            </div>
            <div className="border-b border-border/60 p-4 lg:border-b-0">
              <p className="text-xs font-medium text-muted-foreground">{t('kpiDrips')}</p>
              <p className="mt-1.5 font-heading text-xl font-semibold tracking-[-0.02em] tabular-nums text-foreground">
                {analytics?.summary.activeSequences ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {segments.length} smart segments
              </p>
            </div>
            <div className="border-b border-border/60 p-4 lg:border-b-0">
              <p className="text-xs font-medium text-muted-foreground">{t('kpiExperiments')}</p>
              <p className="mt-1.5 font-heading text-xl font-semibold tracking-[-0.02em] tabular-nums text-foreground">
                {campaigns.length}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {analytics?.summary.runningExperiments ?? 0} live tests
              </p>
            </div>
            <div className="col-span-2 bg-primary-soft/55 p-4 sm:col-span-2 lg:col-span-1">
              <p className="text-xs font-medium text-muted-foreground">{t('kpiRevenue')}</p>
              <p className="mt-1.5 font-heading text-xl font-semibold tracking-[-0.02em] tabular-nums text-primary">
                {formatCurrency(analytics?.funnel.wonRevenue ?? 0, defaultCurrency)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {analytics?.funnel.redemptions ?? 0} coupon sales
              </p>
            </div>
          </>
        )}
      </div>

      {loading ? (
        <SkeletonCard className="h-64" />
      ) : (
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
          <TabsList>
            <TabsTrigger value="presence">{t('tabs.presence')}</TabsTrigger>
            <TabsTrigger value="links">{t('tabs.links')}</TabsTrigger>
            <TabsTrigger value="leads">{t('tabs.leads')}</TabsTrigger>
            <TabsTrigger value="drips">{t('tabs.drips')}</TabsTrigger>
            <TabsTrigger value="campaigns">{t('tabs.campaigns')}</TabsTrigger>
            <TabsTrigger value="roi">{t('tabs.roi')}</TabsTrigger>
          </TabsList>

          <TabsContent value="presence">
            <OmnichannelPresenceTab
              report={presence}
              links={links}
              coupons={coupons}
              currency={defaultCurrency}
              canEdit={canEdit}
              canAdmin={canAdmin}
              onRefresh={loadAll}
              onJumpToLinks={() => setActiveTab('links')}
            />
          </TabsContent>

          <TabsContent value="links">
            <GrowthLinksTab
              links={links}
              tags={tags}
              canEdit={canEdit}
              onRefresh={loadAll}
            />
          </TabsContent>

          <TabsContent value="leads">
            <LeadSegmentsTab
              leads={leads}
              segments={segments}
              tags={tags}
              canEdit={canEdit}
              onRefresh={loadAll}
            />
          </TabsContent>

          <TabsContent value="drips">
            <DripSequencesTab
              sequences={sequences}
              segments={segments}
              coupons={coupons}
              canEdit={canEdit}
              onRefresh={loadAll}
            />
          </TabsContent>

          <TabsContent value="campaigns">
            <AbCampaignsTab
              campaigns={campaigns}
              segments={segments}
              coupons={coupons}
              canEdit={canEdit}
              onRefresh={loadAll}
            />
          </TabsContent>

          <TabsContent value="roi">
            <RoiCouponsTab
              analytics={analytics}
              coupons={coupons}
              systemHealth={systemHealth}
              currency={defaultCurrency}
              canEdit={canEdit}
              onRefresh={loadAll}
              onRefreshHealth={loadHealth}
            />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
