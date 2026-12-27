'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  AlertCircle,
  RefreshCw,
  Keyboard,
} from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/ui/page-header';
import { PageSkeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';
import { JarvisCommandTab } from '@/components/jarvis/jarvis-command-tab';
import { JarvisActionsTab } from '@/components/jarvis/jarvis-actions-tab';
import { JarvisKnowledgeHubTab } from '@/components/jarvis/jarvis-knowledge-hub-tab';
import { JarvisAutonomyTab } from '@/components/jarvis/jarvis-autonomy-tab';
import type { JarvisOverviewPayload } from '@/types/jarvis';

type JarvisTab = 'command' | 'actions' | 'knowledge' | 'autonomy';

const VALID_TABS: ReadonlySet<JarvisTab> = new Set([
  'command',
  'actions',
  'knowledge',
  'autonomy',
]);

function JarvisPageInner() {
  const t = useTranslations('Jarvis');
  const router = useRouter();
  const searchParams = useSearchParams();
  const { accountRole } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;

  const tabParam = searchParams.get('tab') as JarvisTab | null;
  const tab: JarvisTab =
    tabParam && VALID_TABS.has(tabParam) ? tabParam : 'command';
  const setTab = useCallback(
    (next: JarvisTab) => {
      router.replace(`/jarvis?tab=${next}`, { scroll: false });
    },
    [router],
  );
  const [data, setData] = useState<JarvisOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const res = await fetch('/api/jarvis', { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json.error || 'Failed to load Jarvis Command Center';
        setError(msg);
        if (isRefresh) toast.error(msg);
        return;
      }
      setData(json as JarvisOverviewPayload);
      setError(null);
    } catch {
      const msg = 'Could not reach Jarvis API';
      setError(msg);
      if (isRefresh) toast.error(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          data?.config.agent_name
            ? `${data.config.agent_name} — ${t('title')}`
            : t('title')
        }
        description={t('description')}
        badge={
          data ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={data.config.is_enabled ? 'success' : 'secondary'}>
                <span
                  className={`size-1.5 rounded-full ${
                    data.config.is_enabled ? 'bg-success' : 'bg-muted-foreground'
                  }`}
                />
                {data.config.is_enabled ? '24/7 Online' : 'Standby'}
              </Badge>
              {data.config.typing_simulation_enabled && (
                <Badge variant="info">
                  <Keyboard className="size-3" />
                  Typing Sim
                </Badge>
              )}
            </div>
          ) : null
        }
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadOverview(true)}
            disabled={loading || refreshing}
          >
            <RefreshCw className={`size-3.5 ${loading || refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        }
      />

      {loading && !data ? (
        <PageSkeleton cards={4} />
      ) : error && !data ? (
        <Alert variant="destructive" className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" />
            <AlertDescription>{error}</AlertDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadOverview(true)}>
            <RefreshCw className="size-3.5" />
            Retry
          </Button>
        </Alert>
      ) : data ? (
        <Tabs value={tab} onValueChange={(v) => setTab(v as JarvisTab)}>
          <TabsList>
            <TabsTrigger value="command">{t('tabs.command')}</TabsTrigger>
            <TabsTrigger value="actions">
              {t('tabs.actions')}
              {data.todayStats.pendingApprovals > 0 && (
                <span className="ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-md bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums">
                  {data.todayStats.pendingApprovals}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="knowledge">{t('tabs.knowledge')}</TabsTrigger>
            <TabsTrigger value="autonomy">{t('tabs.autonomy')}</TabsTrigger>
          </TabsList>

          <TabsContent value="command" className="mt-4">
            <JarvisCommandTab
              data={data}
              onRefresh={loadOverview}
              onOpenTab={setTab}
            />
          </TabsContent>

          <TabsContent value="actions" className="mt-4">
            <JarvisActionsTab data={data} onRefresh={loadOverview} />
          </TabsContent>

          <TabsContent value="knowledge" className="mt-4">
            <JarvisKnowledgeHubTab
              data={data}
              canEdit={canEdit}
              onRefresh={loadOverview}
            />
          </TabsContent>

          <TabsContent value="autonomy" className="mt-4">
            <JarvisAutonomyTab
              data={data}
              canEdit={canEdit}
              onRefresh={loadOverview}
            />
          </TabsContent>
        </Tabs>
      ) : null}
    </div>
  );
}

export default function JarvisPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={4} />}>
      <JarvisPageInner />
    </Suspense>
  );
}
