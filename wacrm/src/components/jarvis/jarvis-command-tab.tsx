'use client';

import { useState, useRef, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  Activity,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  Radio,
  Send,
  Square,
  Trash2,
  AlertTriangle,
  Globe,
  BookOpen,
  DollarSign,
  Users,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Save,
} from 'lucide-react';
import { IntelligenceSvg, SparkPulseSvg } from '@/components/icons/app-svg';
import { isSendKey } from '@/lib/keyboard';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import type {
  JarvisActionRecord,
  JarvisCampaignRecord,
  JarvisChatMessage,
  JarvisOverviewPayload,
} from '@/types/jarvis';

interface JarvisCommandTabProps {
  data: JarvisOverviewPayload;
  onRefresh: () => Promise<void>;
  onOpenTab: (tab: 'command' | 'actions' | 'knowledge' | 'autonomy') => void;
}

const QUICK_PROMPTS = [
  'Give me a 24h executive briefing across inbox, leads, pipeline & social',
  'Which hot leads need an immediate WhatsApp follow-up? Queue drafts for me',
  'Audit our stalled deals and suggest next best moves',
  'How ready is our Knowledge Base and Buffer omnichannel bridge?',
];

const CAMPAIGN_STATUS_BADGE: Record<string, { label: string; className: string }> = {
  running: {
    label: 'SENDING LIVE',
    className: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-400',
  },
  paused: {
    label: 'PAUSED',
    className: 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-400',
  },
  draft: {
    label: 'READY TO LAUNCH',
    className: 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-400',
  },
  completed: {
    label: 'COMPLETED',
    className: 'border-primary/35 bg-primary-soft text-primary',
  },
  cancelled: {
    label: 'CANCELLED',
    className: 'border-border bg-muted text-muted-foreground',
  },
  failed: {
    label: 'FAILED',
    className: 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-400',
  },
};

export function JarvisCommandTab({
  data,
  onRefresh,
  onOpenTab,
}: JarvisCommandTabProps) {
  const [runningCycle, setRunningCycle] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [localMessagesState, setLocalMessagesState] = useState<{
    base: JarvisChatMessage[];
    items: JarvisChatMessage[];
  }>({ base: data.chatMessages, items: data.chatMessages });
  const [liveCampaignsState, setLiveCampaignsState] = useState<{
    base: JarvisCampaignRecord[] | undefined;
    items: JarvisCampaignRecord[];
  }>({ base: data.campaigns, items: data.campaigns ?? [] });
  const [campaignBusyId, setCampaignBusyId] = useState<string | null>(null);
  const [expandedCampaignId, setExpandedCampaignId] = useState<string | null>(null);
  const [draftTemplates, setDraftTemplates] = useState<Record<string, string>>({});
  const [draftMaxDelay, setDraftMaxDelay] = useState<Record<string, number>>({});
  const [nowTickMs, setNowTickMs] = useState<number>(0);

  const messages =
    localMessagesState.base === data.chatMessages
      ? localMessagesState.items
      : data.chatMessages;
  const campaigns = useMemo(
    () =>
      liveCampaignsState.base === data.campaigns
        ? liveCampaignsState.items
        : (data.campaigns ?? []),
    [liveCampaignsState, data.campaigns]
  );

  const setMessages = (
    updater: JarvisChatMessage[] | ((prev: JarvisChatMessage[]) => JarvisChatMessage[])
  ) => {
    setLocalMessagesState((prev) => {
      const current = prev.base === data.chatMessages ? prev.items : data.chatMessages;
      const next = typeof updater === 'function' ? updater(current) : updater;
      return { base: data.chatMessages, items: next };
    });
  };

  const setCampaigns = (next: JarvisCampaignRecord[]) => {
    setLiveCampaignsState({ base: data.campaigns, items: next });
  };

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pollInFlightRef = useRef(false);
  const prevRunningIdsRef = useRef<Set<string>>(new Set());
  const tempIdCounterRef = useRef(0);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sendingChat]);

  const hasRunningCampaign = campaigns.some((c) => c.status === 'running');

  // Smooth 1s local clock tick for "Next message in Xs" countdown when a campaign is running
  useEffect(() => {
    if (!hasRunningCampaign) return;
    const id = setInterval(() => setNowTickMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasRunningCampaign]);

  // Live poll + due-step tick every 3.5s whenever an outreach campaign is running
  useEffect(() => {
    for (const c of campaigns) {
      if (c.status === 'running') prevRunningIdsRef.current.add(c.id);
    }
    if (!hasRunningCampaign) return;

    const timer = setInterval(async () => {
      if (pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      try {
        const res = await fetch('/api/jarvis/campaigns?tick=1', { cache: 'no-store' });
        if (!res.ok) return;
        const json = (await res.json().catch(() => null)) as {
          campaigns?: JarvisCampaignRecord[];
        } | null;
        if (json?.campaigns) {
          setLiveCampaignsState({ base: data.campaigns, items: json.campaigns });
          for (const updated of json.campaigns) {
            if (
              updated.status === 'completed' &&
              prevRunningIdsRef.current.has(updated.id)
            ) {
              prevRunningIdsRef.current.delete(updated.id);
              toast.success(
                `Campaign "${updated.name}" completed! ${updated.sent_count}/${updated.total_recipients} messages delivered.`
              );
              void onRefresh();
            } else if (
              updated.status === 'paused' &&
              updated.last_error &&
              prevRunningIdsRef.current.has(updated.id)
            ) {
              prevRunningIdsRef.current.delete(updated.id);
              toast.error(`Campaign paused: ${updated.last_error}`);
            }
          }
        }
      } catch {
        // Ignore transient network hiccups
      } finally {
        pollInFlightRef.current = false;
      }
    }, 3500);

    return () => clearInterval(timer);
  }, [hasRunningCampaign, campaigns, data.campaigns, onRefresh]);

  const { ecosystem, config, recentRuns, todayStats } = data;
  const latestRun = recentRuns[0] ?? null;

  const handleCampaignControl = async (
    campaign: JarvisCampaignRecord,
    action?: 'start' | 'resume' | 'pause' | 'cancel',
    saveTemplateEdits = false
  ) => {
    setCampaignBusyId(campaign.id);
    try {
      const payload: Record<string, unknown> = {
        campaignId: campaign.id,
      };
      if (action) payload.action = action;
      if (saveTemplateEdits) {
        if (draftTemplates[campaign.id] !== undefined) {
          payload.messageTemplate = draftTemplates[campaign.id];
          payload.personalizeWithName = false; // Keep exact user-edited text
        }
        if (draftMaxDelay[campaign.id] !== undefined) {
          const maxS = Math.max(2, Number(draftMaxDelay[campaign.id]) || 20);
          payload.maxDelaySeconds = maxS;
          payload.minDelaySeconds = Math.min(campaign.min_delay_seconds, Math.max(1, Math.floor(maxS * 0.3)));
        }
      }

      const res = await fetch('/api/jarvis/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Campaign update failed');
        return;
      }
      if (Array.isArray(json.campaigns)) {
        setCampaigns(json.campaigns as JarvisCampaignRecord[]);
      }
      if (action === 'start' || action === 'resume') {
        if (json.campaign?.status === 'paused' && json.campaign?.last_error) {
          toast.error(`Campaign paused: ${json.campaign.last_error}`);
        } else {
          toast.success(`Campaign is now sending live!`);
        }
      } else if (action === 'pause') {
        toast.info('Campaign paused');
      } else if (action === 'cancel') {
        toast.info('Campaign cancelled');
      } else if (saveTemplateEdits) {
        toast.success('Campaign template & pacing updated');
      }
      await onRefresh();
    } catch {
      toast.error('Network error updating campaign');
    } finally {
      setCampaignBusyId(null);
    }
  };

  const handleRunCycle = async () => {
    setRunningCycle(true);
    try {
      const res = await fetch('/api/jarvis/run', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || 'Failed to run Jarvis brain cycle');
        return;
      }
      const proposed = Array.isArray(json.actions) ? json.actions.length : 0;
      toast.success(
        `${config.agent_name} scanned the entire ecosystem — Health ${json.run?.health_score ?? ecosystem.healthScore}/100 (${proposed} action(s))`
      );
      await onRefresh();
    } catch {
      toast.error('Network error triggering Jarvis scan');
    } finally {
      setRunningCycle(false);
    }
  };

  const handleSendCommand = async (promptOverride?: string) => {
    const text = (promptOverride ?? chatInput).trim();
    if (!text || sendingChat) return;
    setChatInput('');
    setSendingChat(true);

    const optimistic: JarvisChatMessage = {
      id: `temp-${++tempIdCounterRef.current}`,
      account_id: config.account_id,
      user_id: null,
      role: 'user',
      content: text,
      proposed_action_ids: [],
      metadata: {},
      created_at: '',
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const res = await fetch('/api/jarvis/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Jarvis failed to respond');
        setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
        if (!promptOverride) setChatInput(text);
        return;
      }
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimistic.id),
        json.userMessage as JarvisChatMessage,
        json.assistantMessage as JarvisChatMessage,
      ]);
      if (Array.isArray(json.campaigns)) {
        setCampaigns(json.campaigns as JarvisCampaignRecord[]);
      }
      const queued = (json.proposedActions ?? []) as JarvisActionRecord[];
      if (queued.length > 0) {
        toast.success(`${config.agent_name} queued ${queued.length} action(s) for approval`);
      }
      if (queued.length > 0 || Array.isArray(json.campaigns)) {
        await onRefresh();
      }
    } catch {
      toast.error('Network error talking to Jarvis');
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      if (!promptOverride) setChatInput(text);
    } finally {
      setSendingChat(false);
    }
  };

  const handleClearChat = async () => {
    try {
      const res = await fetch('/api/jarvis/chat', { method: 'DELETE' });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        toast.error(json.error || 'Failed to clear chat');
        return;
      }
      setMessages([]);
      toast.success('Command console cleared');
    } catch {
      toast.error('Failed to clear chat');
    }
  };

  const pillars = [
    {
      label: 'Inbox SLA',
      score: ecosystem.pillars.inboxSla,
      max: 20,
      icon: MessageSquare,
      detail: `${ecosystem.inbox.openConversations} open · ${ecosystem.inbox.unansweredOver15m} waiting >15m`,
    },
    {
      label: 'Pipeline',
      score: ecosystem.pillars.pipelineVelocity,
      max: 20,
      icon: DollarSign,
      detail: `${ecosystem.pipeline.openDealsCount} open · ${ecosystem.pipeline.stalledDealsCount} stalled`,
    },
    {
      label: 'Leads',
      score: ecosystem.pillars.leadConversion,
      max: 20,
      icon: Users,
      detail: `${ecosystem.leads.hotCount} Hot · ${ecosystem.leads.hotWithoutDeal.length} without deal`,
    },
    {
      label: 'Omnichannel',
      score: ecosystem.pillars.omnichannelPresence,
      max: 20,
      icon: Globe,
      detail: ecosystem.omnichannel.bufferConnected
        ? `${ecosystem.omnichannel.connectedChannels} channels · ${ecosystem.omnichannel.presenceScore}/100`
        : 'Buffer not connected',
    },
    {
      label: 'Knowledge DNA',
      score: ecosystem.pillars.knowledgeReadiness,
      max: 20,
      icon: BookOpen,
      detail: `${ecosystem.knowledge.companyProfileCompleteness}% bio · ${ecosystem.knowledge.totalDocuments} docs`,
    },
  ];

  const healthColor =
    ecosystem.healthScore >= 75
      ? 'text-success'
      : ecosystem.healthScore >= 50
        ? 'text-warning'
        : 'text-destructive';

  const visibleCampaigns = campaigns
    .filter((c) => c.status !== 'cancelled')
    .slice(0, 3);

  return (
    <div className="space-y-5">
      {/* Top Ecosystem Health + Brain Control Banner */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 pb-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="h-4 w-4 text-primary" />
                360° Ecosystem Health Score
              </CardTitle>
              <CardDescription>
                Live telemetry across WhatsApp Inbox, Leads, Pipeline, Buffer Omnichannel & Knowledge Base
              </CardDescription>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right">
                <p className={`text-3xl font-semibold tracking-[-0.03em] leading-none tabular-nums ${healthColor}`}>
                  {ecosystem.healthScore}
                  <span className="text-sm font-normal text-muted-foreground">/100</span>
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {config.is_enabled ? '24/7 Loop Active' : 'Manual Mode'}
                </p>
              </div>
              <Button onClick={handleRunCycle} disabled={runningCycle} size="sm">
                {runningCycle ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Play className="mr-2 h-4 w-4" />
                )}
                Run Brain Cycle
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              {pillars.map((p) => {
                const Icon = p.icon;
                const pct = Math.round((p.score / p.max) * 100);
                return (
                  <div
                    key={p.label}
                    className="rounded-lg border border-border/80 bg-muted/30 p-3"
                  >
                    <div className="flex items-center justify-between gap-1 text-xs font-medium text-foreground">
                      <span className="flex min-w-0 items-center gap-1.5 truncate">
                        <Icon className="size-3.5 shrink-0 text-primary" />
                        <span className="truncate">{p.label}</span>
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums">
                        {p.score}/{p.max}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="mt-1.5 truncate text-[11px] text-muted-foreground" title={p.detail}>
                      {p.detail}
                    </p>
                  </div>
                );
              })}
            </div>

            {/* Latest Executive Briefing */}
            <div className="rounded-lg border border-primary/20 bg-primary/5 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <SparkPulseSvg className="h-3.5 w-3.5" />
                  Latest {config.agent_name} Executive Briefing
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {config.last_cycle_at
                    ? `Last scan: ${new Date(config.last_cycle_at).toLocaleString()}`
                    : 'Not scanned yet — click Run Brain Cycle'}
                </span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-foreground">
                {config.last_cycle_summary ||
                  latestRun?.executive_summary ||
                  `${config.agent_name} is ready to analyze your entire CRM ecosystem, score leads, monitor inbox SLAs, check Buffer social channels, and execute personalized WhatsApp outreach campaigns.`}
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Employee Telemetry + Quick Status */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <IntelligenceSvg className="h-4 w-4 text-primary" />
              {config.agent_name} Status
            </CardTitle>
            <CardDescription>{config.agent_role}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
              <span className="text-xs text-muted-foreground">Autonomy Mode</span>
              <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-semibold capitalize text-primary">
                {config.autonomy_mode}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-border/80 px-3 py-2">
              <span className="text-xs text-muted-foreground">Human Typing Sim</span>
              <span
                className={`text-xs font-semibold ${config.typing_simulation_enabled ? 'text-success' : 'text-muted-foreground'
                  }`}
              >
                {config.typing_simulation_enabled
                  ? `ON (${config.typing_speed_profile})`
                  : 'OFF'}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
              <span className="text-xs text-muted-foreground">Pending Approvals</span>
              <button
                type="button"
                onClick={() => onOpenTab('actions')}
                className="text-xs font-semibold text-primary hover:underline"
              >
                {todayStats.pendingApprovals} waiting →
              </button>
            </div>
            <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
              <span className="text-xs text-muted-foreground">Executed Today</span>
              <span className="text-xs font-semibold text-foreground">
                {todayStats.actionsExecutedToday} / {config.max_autonomous_actions_per_day}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
              <span className="text-xs text-muted-foreground">Knowledge Base</span>
              <button
                type="button"
                onClick={() => onOpenTab('knowledge')}
                className="text-xs font-semibold text-primary hover:underline"
              >
                {ecosystem.knowledge.totalDocuments} docs ({ecosystem.knowledge.totalChunks} chunks) →
              </button>
            </div>

            {ecosystem.knowledge.companyProfileCompleteness < 50 && (
              <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft p-3 text-xs leading-relaxed text-warning">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
                <div>
                  Connect your Company Bio, website links, or business docs so {config.agent_name} speaks accurately for your brand.
                  <button
                    type="button"
                    onClick={() => onOpenTab('knowledge')}
                    className="ml-1 cursor-pointer font-semibold underline"
                  >
                    Open Knowledge Hub
                  </button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Live Personalized Outreach Campaign Monitor */}
      {visibleCampaigns.length > 0 && (
        <Card className="border-primary/30">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-[15px]">
                <Radio className="size-4 text-primary" />
                Live Personalized Outreach Campaigns ({visibleCampaigns.length})
              </CardTitle>
              <CardDescription>
                Real-time WhatsApp delivery telemetry, human pacing countdown, and thread sync into Inbox
              </CardDescription>
            </div>
            <Link
              href="/inbox"
              className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              Open Inbox Threads
              <ExternalLink className="h-3 w-3" />
            </Link>
          </CardHeader>
          <CardContent className="space-y-3">
            {visibleCampaigns.map((camp) => {
              const badge = CAMPAIGN_STATUS_BADGE[camp.status] ?? CAMPAIGN_STATUS_BADGE.draft!;
              const processed = camp.sent_count + camp.failed_count;
              const pct =
                camp.total_recipients > 0
                  ? Math.min(100, Math.round((processed / camp.total_recipients) * 100))
                  : 0;
              const pendingCount =
                camp.pending_count ?? Math.max(0, camp.total_recipients - processed);
              const isBusy = campaignBusyId === camp.id;
              const isExpanded = expandedCampaignId === camp.id;
              const nextSeconds =
                camp.status === 'running' && camp.next_send_at && nowTickMs > 0
                  ? Math.max(0, Math.ceil((Date.parse(camp.next_send_at) - nowTickMs) / 1000))
                  : null;

              return (
                <div
                  key={camp.id}
                  className="space-y-3 rounded-xl border border-border bg-muted/20 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-sm font-semibold text-foreground">{camp.name}</h4>
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold uppercase ${badge.className}`}
                        >
                          {camp.status === 'running' && (
                            <span className="size-1.5 rounded-full bg-success" />
                          )}
                          {badge.label}
                        </span>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          Random delay: {camp.min_delay_seconds}s–{camp.max_delay_seconds}s
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                        <span className="font-semibold text-success">
                          Sent: {camp.sent_count}/{camp.total_recipients}
                        </span>
                        <span className="text-muted-foreground">Pending: {pendingCount}</span>
                        {camp.failed_count > 0 && (
                          <span className="font-medium text-destructive">Failed: {camp.failed_count}</span>
                        )}
                        {camp.replied_count > 0 && (
                          <span className="font-semibold text-info">
                            Replied: {camp.replied_count}
                          </span>
                        )}
                        {camp.skipped_invalid_count > 0 && (
                          <span className="text-warning">
                            Skipped (no phone): {camp.skipped_invalid_count}
                          </span>
                        )}
                      </div>

                      {camp.status === 'running' && (
                        <p className="text-xs text-emerald-700 dark:text-emerald-400">
                          {nextSeconds !== null && nextSeconds > 0
                            ? `Next message${camp.next_recipient_name ? ` to "${camp.next_recipient_name}"` : ''} in ${nextSeconds}s…`
                            : `Simulating typing & sending${camp.next_recipient_name ? ` to "${camp.next_recipient_name}"` : ''} now…`}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {(camp.status === 'draft' || camp.status === 'paused') && (
                        <Button
                          size="sm"
                          disabled={isBusy}
                          onClick={() =>
                            void handleCampaignControl(
                              camp,
                              camp.started_at ? 'resume' : 'start'
                            )
                          }
                        >
                          {isBusy ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Play className="mr-1.5 h-3.5 w-3.5" />
                          )}
                          {camp.started_at ? 'Resume Campaign' : 'Start Campaign'}
                        </Button>
                      )}
                      {camp.status === 'running' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => void handleCampaignControl(camp, 'pause')}
                        >
                          {isBusy ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Pause className="mr-1.5 h-3.5 w-3.5" />
                          )}
                          Pause
                        </Button>
                      )}
                      {(camp.status === 'draft' ||
                        camp.status === 'running' ||
                        camp.status === 'paused') && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isBusy}
                            onClick={() => void handleCampaignControl(camp, 'cancel')}
                          >
                            <Square className="mr-1 h-3 w-3" />
                            Cancel
                          </Button>
                        )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setExpandedCampaignId(isExpanded ? null : camp.id)
                        }
                      >
                        {isExpanded ? (
                          <>
                            Hide Details <ChevronUp className="ml-1 h-3.5 w-3.5" />
                          </>
                        ) : (
                          <>
                            Template & Log <ChevronDown className="ml-1 h-3.5 w-3.5" />
                          </>
                        )}
                      </Button>
                    </div>
                  </div>

                  {/* Progress bar */}
                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  {camp.last_error && (
                    <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-400">
                      <strong>Last Delivery Alert:</strong> {camp.last_error}
                    </div>
                  )}

                  {isExpanded && (
                    <div className="space-y-3 border-t border-border pt-3">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-xs font-semibold text-foreground">
                            Message Template (supports <code>{'{{name}}'}</code>,{' '}
                            <code>{'{{first_name}}'}</code>, <code>{'{{company}}'}</code>)
                          </label>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="text-muted-foreground">Max delay (s):</span>
                            <Input
                              type="number"
                              min={2}
                              max={3600}
                              className="h-7 w-20 text-xs"
                              value={draftMaxDelay[camp.id] ?? camp.max_delay_seconds}
                              onChange={(e) =>
                                setDraftMaxDelay((prev) => ({
                                  ...prev,
                                  [camp.id]: Number(e.target.value),
                                }))
                              }
                            />
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() => void handleCampaignControl(camp, undefined, true)}
                            >
                              <Save className="mr-1 h-3 w-3" />
                              Save Template
                            </Button>
                          </div>
                        </div>
                        <Textarea
                          rows={5}
                          className="text-xs"
                          value={draftTemplates[camp.id] ?? camp.message_template}
                          onChange={(e) =>
                            setDraftTemplates((prev) => ({
                              ...prev,
                              [camp.id]: e.target.value,
                            }))
                          }
                        />
                        {camp.sample_preview && (
                          <div className="rounded-lg border border-border bg-card p-2.5 text-xs text-muted-foreground">
                            <span className="font-semibold text-foreground">
                              Rendered Preview:{' '}
                            </span>
                            <span className="whitespace-pre-wrap">{camp.sample_preview}</span>
                          </div>
                        )}
                      </div>

                      {camp.recent_recipients && camp.recent_recipients.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-foreground">
                            Recent Recipient Deliveries
                          </p>
                          <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-border bg-card p-2 text-xs">
                            {camp.recent_recipients.map((r) => (
                              <div
                                key={r.id}
                                className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 py-1 last:border-0"
                              >
                                <span className="font-medium text-foreground">
                                  {r.recipient_name} (+{r.phone})
                                </span>
                                <span
                                  className={
                                    r.status === 'failed'
                                      ? 'font-medium text-destructive'
                                      : r.status === 'replied'
                                        ? 'font-semibold text-info'
                                        : 'font-medium text-success'
                                  }
                                >
                                  {r.status.toUpperCase()}
                                  {r.error_message ? ` — ${r.error_message}` : ''}
                                  {r.sent_at
                                    ? ` · ${new Date(r.sent_at).toLocaleTimeString()}`
                                    : ''}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Direct Jarvis Command Console */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <SparkPulseSvg className="h-4 w-4 text-primary" />
              Talk to {config.agent_name} — Live Ecosystem & Campaign Console
            </CardTitle>
            <CardDescription>
              Paste contact tables/CSVs + an outreach template to launch personalized human-paced WhatsApp campaigns, or ask anything about your CRM.
            </CardDescription>
          </div>
          {messages.length > 0 && (
            <Button variant="ghost" size="sm" onClick={handleClearChat}>
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              Clear
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp}
                type="button"
                disabled={sendingChat}
                onClick={() => void handleSendCommand(qp)}
                className="rounded-full border border-border bg-muted/40 px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground disabled:opacity-50"
              >
                {qp}
              </button>
            ))}
          </div>

          <div
            ref={scrollRef}
            className="h-[46dvh] min-h-[260px] space-y-3 overflow-y-auto rounded-xl border border-border/80 bg-muted/25 p-4 sm:h-80"
          >
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center text-sm text-muted-foreground">
                <IntelligenceSvg className="mb-2 h-8 w-8 text-primary/60" />
                <p className="font-medium text-foreground">
                  {config.agent_name} is online and ready to execute campaigns
                </p>
                <p className="mt-1 max-w-md text-xs">
                  Paste a list of contacts + a message template (e.g. &ldquo;Send a personalized message at random timing under 20s&rdquo;), inspect VIP threads, or audit your pipeline.
                </p>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${m.role === 'user'
                      ? 'bg-primary text-primary-foreground'
                      : 'border border-border bg-card text-foreground'
                      }`}
                  >
                    {m.content}
                    {m.role === 'assistant' && m.proposed_action_ids?.length > 0 && (
                      <div className="mt-2 border-t border-border pt-2">
                        <button
                          type="button"
                          onClick={() => onOpenTab('actions')}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Review {m.proposed_action_ids.length} queued action(s) in Action Queue →
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
            {sendingChat && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                  {config.agent_name} is executing & verifying live CRM state…
                </div>
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendCommand();
            }}
            className="flex items-end gap-2"
          >
            <Textarea
              rows={2}
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => {
                if (isSendKey(e)) {
                  e.preventDefault();
                  void handleSendCommand();
                }
              }}
              placeholder={`Command ${config.agent_name} or paste multi-line contacts + template (Enter to send, Shift+Enter for new line)…`}
              disabled={sendingChat}
              className="max-h-40 min-h-[44px] resize-y text-sm"
            />
            <Button type="submit" disabled={sendingChat || !chatInput.trim()} className="h-11 shrink-0">
              {sendingChat ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
