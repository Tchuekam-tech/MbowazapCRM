'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  Pause,
  Play,
  Plus,
  Trash2,
  Webhook,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RequireRole } from '@/components/auth/require-role';
import { useAuth } from '@/hooks/use-auth';
import {
  WEBHOOK_EVENTS,
  WEBHOOK_EVENT_DESCRIPTIONS,
  type WebhookEvent,
} from '@/lib/webhooks/events';
import { SettingsPanelHead } from './settings-panel-head';

interface WebhookEndpointItem {
  id: string;
  url: string;
  events: string[];
  is_active: boolean;
  last_delivery_at: string | null;
  failure_count: number;
  created_at: string;
}

function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function WebhooksSettings() {
  const { canEditSettings } = useAuth();
  const t = useTranslations('Settings.webhooks');

  const [endpoints, setEndpoints] = useState<WebhookEndpointItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/account/webhooks', { cache: 'no-store' });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      const data = (await res.json()) as { webhooks: WebhookEndpointItem[] };
      setEndpoints(data.webhooks ?? []);
    } catch (err) {
      console.error('[WebhooksSettings] load error:', err);
      toast.error(t('networkError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleToggle(ep: WebhookEndpointItem) {
    setBusyId(ep.id);
    try {
      const nextActive = !ep.is_active;
      const res = await fetch(`/api/account/webhooks/${ep.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: nextActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || t('updateFailed'));
        return;
      }
      setEndpoints((prev) =>
        prev.map((item) => (item.id === ep.id ? data.webhook : item))
      );
      toast.success(nextActive ? t('enabledSuccess') : t('pausedSuccess'));
    } catch (err) {
      console.error('[WebhooksSettings] toggle error:', err);
      toast.error(t('networkError'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(ep: WebhookEndpointItem) {
    setBusyId(ep.id);
    try {
      const res = await fetch(`/api/account/webhooks/${ep.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || t('deleteFailed'));
        return;
      }
      setEndpoints((prev) => prev.filter((item) => item.id !== ep.id));
      toast.success(t('deleteSuccess'));
    } catch (err) {
      console.error('[WebhooksSettings] delete error:', err);
      toast.error(t('networkError'));
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="text-primary size-6 animate-spin" />
      </div>
    );
  }

  return (
    <section className="animate-in fade-in-50 space-y-6 duration-200">
      <SettingsPanelHead
        title={t('title')}
        description={t.rich('description', {
          headerCode: (chunks) => <code className="text-xs">{chunks}</code>,
        })}
        action={
          <RequireRole min="admin">
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              {t('addEndpoint')}
            </Button>
          </RequireRole>
        }
      />

      {endpoints.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-10 text-center">
            <Webhook className="text-muted-foreground size-6" />
            <p className="mt-3 text-sm font-medium text-foreground">
              {t('emptyTitle')}
            </p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              {t('emptyDesc')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {endpoints.map((ep) => {
            const busy = busyId === ep.id;
            return (
              <Card key={ep.id}>
                <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="truncate text-sm font-medium text-foreground">
                        {ep.url}
                      </code>
                      <Badge variant={ep.is_active ? 'default' : 'secondary'}>
                        {ep.is_active ? t('statusActive') : t('statusPaused')}
                      </Badge>
                      {ep.failure_count > 0 && (
                        <Badge
                          variant="outline"
                          className="border-amber-500/40 text-amber-600 dark:text-amber-400"
                        >
                          <AlertTriangle className="mr-1 size-3" />
                          {t('failuresBadge', { count: ep.failure_count })}
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {ep.events.map((evt) => (
                        <span
                          key={evt}
                          className="rounded-md border border-border bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
                        >
                          {evt}
                        </span>
                      ))}
                    </div>

                    <p className="text-xs text-muted-foreground">
                      {ep.last_delivery_at
                        ? t('lastDelivery', {
                            when: fmtDateTime(ep.last_delivery_at),
                          })
                        : t('neverDelivered')}
                    </p>
                  </div>

                  {canEditSettings && (
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleToggle(ep)}
                      >
                        {busy ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : ep.is_active ? (
                          <Pause className="size-3.5" />
                        ) : (
                          <Play className="size-3.5" />
                        )}
                        {ep.is_active ? t('pause') : t('enable')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleDelete(ep)}
                        aria-label={t('delete')}
                        className="text-rose-600 hover:bg-rose-500/10 hover:text-rose-600 dark:text-rose-400"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <CreateWebhookDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(created) => {
          setEndpoints((prev) => [created, ...prev]);
        }}
      />
    </section>
  );
}

function CreateWebhookDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (endpoint: WebhookEndpointItem) => void;
}) {
  const t = useTranslations('Settings.webhooks');
  const [url, setUrl] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<WebhookEvent[]>([
    ...WEBHOOK_EVENTS,
  ]);
  const [saving, setSaving] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  function resetAndClose(nextOpen: boolean) {
    if (!nextOpen) {
      setUrl('');
      setSelectedEvents([...WEBHOOK_EVENTS]);
      setRevealedSecret(null);
      setCopied(false);
    }
    onOpenChange(nextOpen);
  }

  function toggleEvent(evt: WebhookEvent) {
    setSelectedEvents((prev) =>
      prev.includes(evt) ? prev.filter((e) => e !== evt) : [...prev, evt]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim() || selectedEvents.length === 0) return;

    setSaving(true);
    try {
      const res = await fetch('/api/account/webhooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), events: selectedEvents }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || t('createFailed'));
        return;
      }
      onCreated(data.webhook as WebhookEndpointItem);
      setRevealedSecret(data.secret as string);
      toast.success(t('createSuccess'));
    } catch (err) {
      console.error('[WebhooksSettings] create error:', err);
      toast.error(t('networkError'));
    } finally {
      setSaving(false);
    }
  }

  async function handleCopy() {
    if (!revealedSecret) return;
    try {
      await navigator.clipboard.writeText(revealedSecret);
      setCopied(true);
      toast.success(t('secretCopied'));
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  return (
    <Dialog open={open} onOpenChange={resetAndClose}>
      <DialogContent className="sm:max-w-lg">
        {revealedSecret ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('secretTitle')}</DialogTitle>
              <DialogDescription>{t('secretDesc')}</DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div className="flex items-center gap-2 rounded-lg border border-border bg-muted p-3">
                <code className="flex-1 break-all font-mono text-xs text-foreground">
                  {revealedSecret}
                </code>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleCopy()}
                >
                  {copied ? (
                    <Check className="size-3.5" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                </Button>
              </div>
            </div>
            <DialogFooter>
              <Button onClick={() => resetAndClose(false)}>{t('done')}</Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={handleSubmit}>
            <DialogHeader>
              <DialogTitle>{t('dialogTitle')}</DialogTitle>
              <DialogDescription>{t('dialogDesc')}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-1.5">
                <Label htmlFor="webhook-url">{t('urlLabel')}</Label>
                <Input
                  id="webhook-url"
                  type="url"
                  required
                  placeholder="https://hooks.example.com/mbowazap"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label>{t('eventsLabel')}</Label>
                <div className="space-y-2 rounded-lg border border-border p-3">
                  {WEBHOOK_EVENTS.map((evt) => {
                    const checked = selectedEvents.includes(evt);
                    return (
                      <label
                        key={evt}
                        className="flex cursor-pointer items-start gap-2.5 text-sm"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggleEvent(evt)}
                          className="mt-0.5"
                        />
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-medium text-foreground">
                            {evt}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {WEBHOOK_EVENT_DESCRIPTIONS[evt]}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => resetAndClose(false)}
              >
                {t('cancel')}
              </Button>
              <Button
                type="submit"
                disabled={saving || !url.trim() || selectedEvents.length === 0}
              >
                {saving && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                {t('createSubmit')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
