"use client"

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { formatCurrency } from '@/lib/currency'
import type { DigitalPresenceReport, JarvisOverviewPayload } from '@/types'
import {
  ArrowRightSvg,
  IntelligenceSvg,
  MarketingSvg,
} from '@/components/icons/app-svg'

import {
  loadActivity,
  loadConversationsSeries,
  loadMetrics,
  loadPipelineDonut,
  loadResponseTime,
} from '@/lib/dashboard/queries'
import type {
  ActivityItem,
  ConversationsSeriesPoint,
  MetricsBundle,
  PipelineDonutData,
  ResponseTimeSummary,
} from '@/lib/dashboard/types'

import { PageHeader } from '@/components/ui/page-header'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { MetricCard } from '@/components/dashboard/metric-card'
import { SkeletonCard } from '@/components/dashboard/skeleton'
import { ExecutiveCommandBar } from '@/components/dashboard/mobile-home-hero'
import { ConversationsChart } from '@/components/dashboard/conversations-chart'
import { PipelineDonut } from '@/components/dashboard/pipeline-donut'
import { ResponseTimeChart } from '@/components/dashboard/response-time-chart'
import { ActivityFeed } from '@/components/dashboard/activity-feed'
import { AlertCircle, RefreshCw } from 'lucide-react'

import { useTranslations } from 'next-intl'

type RangeDays = 7 | 30 | 90

function getTimeGreeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

export default function DashboardPage() {
  const t = useTranslations('Dashboard.page')
  const { profile, defaultCurrency } = useAuth()
  const [metrics, setMetrics] = useState<MetricsBundle | null>(null)
  const [metricsLoading, setMetricsLoading] = useState(true)
  const [metricsError, setMetricsError] = useState(false)

  const [range, setRange] = useState<RangeDays>(30)
  const [series, setSeries] = useState<Record<RangeDays, ConversationsSeriesPoint[] | null>>({
    7: null,
    30: null,
    90: null,
  })
  const [seriesLoading, setSeriesLoading] = useState(true)

  const [pipeline, setPipeline] = useState<PipelineDonutData | null>(null)
  const [pipelineLoading, setPipelineLoading] = useState(true)

  const [responseTime, setResponseTime] = useState<ResponseTimeSummary | null>(null)
  const [responseTimeLoading, setResponseTimeLoading] = useState(true)

  const [activity, setActivity] = useState<ActivityItem[] | null>(null)
  const [activityLoading, setActivityLoading] = useState(true)
  const [presence, setPresence] = useState<DigitalPresenceReport | null>(null)
  const [jarvis, setJarvis] = useState<JarvisOverviewPayload | null>(null)

  const loadAll = useCallback(() => {
    const db = createClient()
    setMetricsLoading(true)
    setMetricsError(false)

    void loadMetrics(db)
      .then((m) => setMetrics(m))
      .catch((err) => {
        console.error('[dashboard] metrics failed:', err)
        setMetricsError(true)
      })
      .finally(() => setMetricsLoading(false))

    void loadConversationsSeries(db, 30)
      .then((s) => setSeries((prev) => ({ ...prev, 30: s, 7: s.slice(-7) })))
      .catch((err) => {
        console.error('[dashboard] series failed:', err)
        setSeries((prev) => ({ ...prev, 30: prev[30] ?? [], 7: prev[7] ?? [] }))
      })
      .finally(() => setSeriesLoading(false))

    void loadPipelineDonut(db)
      .then((p) => setPipeline(p))
      .catch((err) => {
        console.error('[dashboard] pipeline failed:', err)
        setPipeline({ stages: [], totalValue: 0 })
      })
      .finally(() => setPipelineLoading(false))

    void loadResponseTime(db)
      .then((r) => setResponseTime(r))
      .catch((err) => {
        console.error('[dashboard] response time failed:', err)
        setResponseTime({ buckets: [], thisWeekAvg: null, lastWeekAvg: null })
      })
      .finally(() => setResponseTimeLoading(false))

    void loadActivity(db, 50)
      .then((a) => setActivity(a))
      .catch((err) => {
        console.error('[dashboard] activity failed:', err)
        setActivity([])
      })
      .finally(() => setActivityLoading(false))

    void fetch('/api/marketing/buffer')
      .then((r) => (r.ok ? r.json() : null))
      .then((p) => { if (p) setPresence(p as DigitalPresenceReport) })
      .catch(() => {})

    void fetch('/api/jarvis')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (j) setJarvis(j as JarvisOverviewPayload) })
      .catch(() => {})
  }, [])

  useEffect(() => {
    loadAll()
  }, [loadAll])

  const handleRangeChange = useCallback(
    (r: RangeDays) => {
      setRange(r)
      if (series[r] !== null) return
      setSeriesLoading(true)
      const db = createClient()
      loadConversationsSeries(db, r)
        .then((s) => setSeries((prev) => ({ ...prev, [r]: s })))
        .catch((err) => {
          console.error('[dashboard] series failed:', err)
          setSeries((prev) => ({ ...prev, [r]: [] }))
        })
        .finally(() => setSeriesLoading(false))
    },
    [series],
  )

  const firstName =
    profile?.full_name?.trim().split(/\s+/)[0] ||
    profile?.email?.split('@')[0] ||
    ''

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`${getTimeGreeting()}${firstName ? `, ${firstName}` : ''}`}
        title={t('title')}
        description={t('description')}
        actions={
          <Button render={<Link href="/inbox" />}>
            Open Inbox
            <ArrowRightSvg className="size-3.5" />
          </Button>
        }
      />

      {/* Executive Ask Jarvis Command Bar */}
      <ExecutiveCommandBar jarvis={jarvis} />

      {/* 4 Primary KPIs */}
      {metricsError ? (
        <Alert variant="destructive" className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" />
            <AlertDescription>
              Unable to load workspace metrics right now.
            </AlertDescription>
          </div>
          <Button variant="outline" size="sm" onClick={loadAll}>
            <RefreshCw className="size-3.5" />
            Retry
          </Button>
        </Alert>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {metricsLoading || !metrics ? (
            Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
          ) : (
            <>
              <MetricCard
                title={t('activeConversations')}
                value={metrics.activeConversations.current.toLocaleString()}
                delta={{
                  sign: metrics.activeConversations.previous,
                  label: deltaLabel(
                    metrics.activeConversations.previous,
                    t('newTodayVsYesterday'),
                    t('noChange', { suffix: t('newTodayVsYesterday') }),
                  ),
                }}
              />
              <MetricCard
                title={t('newContactsToday')}
                value={metrics.newContactsToday.current.toLocaleString()}
                delta={{
                  sign:
                    metrics.newContactsToday.current - metrics.newContactsToday.previous,
                  label: deltaLabel(
                    metrics.newContactsToday.current - metrics.newContactsToday.previous,
                    t('vsYesterday'),
                    t('noChange', { suffix: t('vsYesterday') }),
                  ),
                }}
              />
              <MetricCard
                title={t('openDealsValue')}
                value={formatCurrency(metrics.openDealsValue, defaultCurrency)}
                subtitle={t('openDeals', { count: metrics.openDealsCount })}
              />
              <MetricCard
                title={t('messagesSentToday')}
                value={metrics.messagesSentToday.current.toLocaleString()}
                delta={{
                  sign:
                    metrics.messagesSentToday.current - metrics.messagesSentToday.previous,
                  label: deltaLabel(
                    metrics.messagesSentToday.current - metrics.messagesSentToday.previous,
                    t('vsYesterday'),
                    t('noChange', { suffix: t('vsYesterday') }),
                  ),
                }}
              />
            </>
          )}
        </div>
      )}

      {/* 2-Column System Status Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="surface-card flex flex-col justify-between gap-4 rounded-xl border border-border/90 bg-card p-5">
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary-soft text-primary">
              <IntelligenceSvg className="size-4.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">
                  {jarvis?.config?.agent_name || 'Jarvis'} · Autonomous AI
                </p>
                <Badge variant={jarvis?.config?.is_enabled ? 'success' : 'secondary'}>
                  {jarvis?.config?.is_enabled
                    ? `Online · ${(jarvis.config.autonomy_mode || 'copilot').toUpperCase()}`
                    : 'Standby'}
                </Badge>
                {jarvis?.ecosystem && (
                  <Badge variant="default" className="tabular-nums">
                    Health {jarvis.ecosystem.healthScore}/100
                  </Badge>
                )}
              </div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
                {jarvis?.ecosystem
                  ? `${jarvis.todayStats?.pendingApprovals ?? 0} pending approvals · ${jarvis.ecosystem.knowledge?.companyProfileCompleteness ?? 0}% Company DNA · ${jarvis.ecosystem.knowledge?.totalDocuments ?? 0} KB sources`
                  : 'Connect your Company Bio, websites, and documents to run 24/7 ecosystem monitoring.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" render={<Link href="/jarvis?tab=knowledge" />}>
              Knowledge Hub
            </Button>
            <Button variant="secondary" size="sm" render={<Link href="/jarvis" />}>
              Open Console
              <ArrowRightSvg className="size-3.5" />
            </Button>
          </div>
        </div>

        <div className="surface-card flex flex-col justify-between gap-4 rounded-xl border border-border/90 bg-card p-5">
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary-soft text-primary">
              <MarketingSvg className="size-4.5" />
            </div>
            <div className="min-w-0 flex-1">
              {presence?.connected ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[14px] font-semibold tracking-[-0.01em] text-foreground tabular-nums">
                      Omnichannel Presence · {presence.presenceScore}/100
                    </p>
                    <Badge variant="success">
                      {presence.totals.connectedChannels} Buffer channels
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground tabular-nums">
                    {presence.totals.impressions.toLocaleString()} impressions ·{' '}
                    {presence.totals.engagements.toLocaleString()} engagements ·{' '}
                    {presence.totals.socialDrivenWaLeads.toLocaleString()} social-driven WhatsApp leads
                  </p>
                </>
              ) : (
                <>
                  <p className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">
                    Omnichannel Digital Presence
                  </p>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
                    Connect your Buffer API key to unify Instagram, LinkedIn, Facebook, X & TikTok metrics with WhatsApp CRM revenue.
                  </p>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center">
            <Button variant="secondary" size="sm" render={<Link href="/marketing?tab=presence" />}>
              {presence?.connected ? 'Open Analytics' : 'Connect Buffer API'}
              <ArrowRightSvg className="size-3.5" />
            </Button>
          </div>
        </div>
      </div>

      {/* Primary Analytics Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="h-full lg:col-span-3">
          <ConversationsChart
            series={series}
            loading={seriesLoading}
            range={range}
            onRangeChange={handleRangeChange}
          />
        </div>
        <div className="h-full lg:col-span-2">
          <PipelineDonut
            data={pipeline}
            loading={pipelineLoading}
            currency={defaultCurrency}
          />
        </div>
      </div>

      {/* Response Speed + Activity Feed */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <ResponseTimeChart data={responseTime} loading={responseTimeLoading} />
        </div>
        <div className="lg:col-span-3">
          <ActivityFeed items={activity} loading={activityLoading} />
        </div>
      </div>
    </div>
  )
}

function deltaLabel(delta: number, suffix: string, noChangeLabel: string): string {
  if (delta === 0) return noChangeLabel
  const sign = delta > 0 ? '+' : ''
  return `${sign}${delta.toLocaleString()} ${suffix}`
}
