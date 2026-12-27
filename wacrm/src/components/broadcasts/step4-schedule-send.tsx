'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { MessageTemplate } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ArrowLeft, CalendarClock, Send, Loader2, Users, Save } from 'lucide-react';
import { useTranslations } from 'next-intl';

function defaultLocalScheduleValue(): string {
  const target = new Date(Date.now() + 60 * 60 * 1000);
  target.setSeconds(0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`;
}

interface AudienceConfig {
  type: string;
  tagIds?: string[];
  excludeTagIds?: string[];
  customField?: {
    fieldId: string;
    operator: string;
    value: string;
  };
  csvContacts?: { phone: string; name?: string }[];
}

interface Step4Props {
  name: string;
  onNameChange: (name: string) => void;
  template: MessageTemplate;
  audience: AudienceConfig;
  onSend: () => void;
  onSchedule?: (scheduledAtIso: string) => void;
  onSaveDraft?: () => void;
  onBack: () => void;
  isProcessing: boolean;
  progress: number;
}

export function Step4ScheduleSend({
  name,
  onNameChange,
  template,
  audience,
  onSend,
  onSchedule,
  onSaveDraft,
  onBack,
  isProcessing,
  progress,
}: Step4Props) {
  const t = useTranslations('Broadcasts.wizard');
  const [showConfirm, setShowConfirm] = useState(false);
  const [deliveryMode, setDeliveryMode] = useState<'now' | 'schedule'>('now');
  const [scheduledLocal, setScheduledLocal] = useState<string>(() =>
    defaultLocalScheduleValue(),
  );
  const [estimatedReach, setEstimatedReach] = useState<number>(0);
  const [loadingReach, setLoadingReach] = useState(true);

  const scheduledDate =
    deliveryMode === 'schedule' && scheduledLocal
      ? new Date(scheduledLocal)
      : null;
  const isScheduleValid =
    deliveryMode === 'now' ||
    (scheduledDate !== null &&
      !Number.isNaN(scheduledDate.getTime()) &&
      scheduledDate.getTime() > Date.now() + 60_000);

  useEffect(() => {
    async function calculateReach() {
      setLoadingReach(true);
      try {
        const supabase = createClient();

        const excludedIds = new Set<string>();
        if (audience.excludeTagIds && audience.excludeTagIds.length > 0) {
          const { data: exRows } = await supabase
            .from('contact_tags')
            .select('contact_id')
            .in('tag_id', audience.excludeTagIds);
          for (const r of exRows ?? []) excludedIds.add(r.contact_id);
        }

        if (audience.type === 'all') {
          if (excludedIds.size === 0) {
            const { count } = await supabase
              .from('contacts')
              .select('*', { count: 'exact', head: true });
            setEstimatedReach(count ?? 0);
          } else {
            const { data: allRows } = await supabase.from('contacts').select('id');
            setEstimatedReach(
              (allRows ?? []).filter((c) => !excludedIds.has(c.id)).length,
            );
          }
        } else if (audience.type === 'tags' && audience.tagIds && audience.tagIds.length > 0) {
          const { data: contactTags } = await supabase
            .from('contact_tags')
            .select('contact_id')
            .in('tag_id', audience.tagIds);

          const uniqueIds = new Set(
            (contactTags ?? [])
              .map((ct) => ct.contact_id)
              .filter((id) => !excludedIds.has(id)),
          );
          setEstimatedReach(uniqueIds.size);
        } else if (audience.type === 'custom_field' && audience.customField?.fieldId) {
          const { fieldId, operator, value } = audience.customField;
          let q = supabase
            .from('contact_custom_values')
            .select('contact_id')
            .eq('field_id', fieldId);
          if (operator === 'is') q = q.eq('value', value);
          else if (operator === 'is_not') q = q.neq('value', value);
          else if (operator === 'contains') q = q.ilike('value', `%${value}%`);
          else if (operator === 'is_not_empty') q = q.neq('value', '');
          const { data: cfRows } = await q;
          const uniqueIds = new Set(
            (cfRows ?? [])
              .map((r) => r.contact_id)
              .filter((id) => !excludedIds.has(id)),
          );
          setEstimatedReach(uniqueIds.size);
        } else if (audience.type === 'csv' && audience.csvContacts) {
          setEstimatedReach(audience.csvContacts.length);
        } else {
          setEstimatedReach(0);
        }
      } finally {
        setLoadingReach(false);
      }
    }

    calculateReach();
  }, [audience]);

  const audienceLabel =
    audience.type === 'all'
      ? t('scheduleSend.audienceAll')
      : audience.type === 'tags'
        ? t('scheduleSend.audienceTags')
        : audience.type === 'csv'
          ? t('scheduleSend.audienceCsv')
          : t('scheduleSend.audienceField');

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{t('scheduleSend.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('scheduleSend.subtitle')}
        </p>
      </div>

      {/* Broadcast Name */}
      <div>
        <label className="mb-1.5 block text-sm font-medium text-foreground">{t('scheduleSend.broadcastName')}</label>
        <Input
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder={t('scheduleSend.broadcastNamePlaceholder')}
          className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
        />
      </div>

      {/* Delivery Timing (Send Now vs Schedule) */}
      {onSchedule && (
        <div className="rounded-xl border border-border bg-card/50 p-4 space-y-3">
          <p className="text-sm font-medium text-foreground">
            {t('scheduleSend.deliveryTiming')}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDeliveryMode('now')}
              className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                deliveryMode === 'now'
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground'
              }`}
            >
              <Send className="h-3.5 w-3.5" />
              {t('scheduleSend.deliveryNow')}
            </button>
            <button
              type="button"
              onClick={() => setDeliveryMode('schedule')}
              className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                deliveryMode === 'schedule'
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground'
              }`}
            >
              <CalendarClock className="h-3.5 w-3.5" />
              {t('scheduleSend.deliveryLater')}
            </button>
          </div>
          {deliveryMode === 'schedule' && (
            <div className="space-y-1.5 pt-1">
              <label
                htmlFor="broadcast-schedule-at"
                className="block text-xs font-medium text-muted-foreground"
              >
                {t('scheduleSend.scheduleAtLabel')}
              </label>
              <Input
                id="broadcast-schedule-at"
                type="datetime-local"
                value={scheduledLocal}
                onChange={(e) => setScheduledLocal(e.target.value)}
                className="border-border bg-background text-foreground"
              />
              {!isScheduleValid ? (
                <p className="text-xs text-rose-600 dark:text-rose-400">
                  {t('scheduleSend.scheduleFutureError')}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t('scheduleSend.scheduleTimezoneHint')}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Summary Card */}
      <div className="rounded-xl border border-border bg-card/50 p-4 space-y-3">
        <p className="text-sm font-medium text-foreground">{t('scheduleSend.summary')}</p>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.template')}</p>
            <p className="text-foreground">{template.name}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.audience')}</p>
            <p className="text-foreground">{audienceLabel}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.estimatedReach')}</p>
            <div className="flex items-center gap-1.5">
              {loadingReach ? (
                <Loader2 className="h-3 w-3 animate-spin text-primary" />
              ) : (
                <>
                  <Users className="h-3.5 w-3.5 text-primary" />
                  <p className="font-medium text-foreground">{estimatedReach.toLocaleString()}</p>
                </>
              )}
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.language')}</p>
            <p className="text-foreground">{template.language ?? 'en_US'}</p>
          </div>
        </div>
      </div>

      {/* Processing overlay */}
      {isProcessing && (
        <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <p className="text-sm font-medium text-foreground">{t('scheduleSend.sending')}</p>
            </div>
            <span className="text-xs font-medium text-primary">{progress}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-muted">
            <div
              className="h-1.5 rounded-full bg-primary transition-all duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <Button
          variant="outline"
          onClick={onBack}
          disabled={isProcessing}
          className="border-border text-muted-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('back')}
        </Button>

        <div className="flex items-center gap-2">
          {onSaveDraft && (
            <Button
              variant="outline"
              onClick={onSaveDraft}
              disabled={!name.trim() || isProcessing}
              className="border-border text-muted-foreground hover:bg-muted disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {t('scheduleSend.saveDraft')}
            </Button>
          )}

          <Dialog open={showConfirm} onOpenChange={setShowConfirm}>
          <DialogTrigger
            render={
              <Button
                disabled={!name.trim() || !isScheduleValid || isProcessing}
                className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              />
            }
          >
            {deliveryMode === 'schedule' ? (
              <>
                <CalendarClock className="h-4 w-4" />
                {t('scheduleSend.scheduleBroadcast')}
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                {t('scheduleSend.sendNow')}
              </>
            )}
          </DialogTrigger>
          <DialogContent className="border-border bg-popover sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-popover-foreground">
                {deliveryMode === 'schedule'
                  ? t('scheduleSend.confirmScheduleTitle')
                  : t('scheduleSend.confirmTitle')}
              </DialogTitle>
              <DialogDescription className="text-muted-foreground">
                {deliveryMode === 'schedule' && scheduledDate
                  ? t.rich('scheduleSend.confirmScheduleDesc', {
                      count: estimatedReach,
                      template: template.name,
                      when: scheduledDate.toLocaleString(),
                      b: (chunks) => (
                        <span className="font-medium text-popover-foreground">{chunks}</span>
                      ),
                    })
                  : t.rich('scheduleSend.confirmDesc', {
                      count: estimatedReach,
                      template: template.name,
                      b: (chunks) => (
                        <span className="font-medium text-popover-foreground">{chunks}</span>
                      ),
                    })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setShowConfirm(false)}
                className="border-border text-muted-foreground"
              >
                {t('cancel')}
              </Button>
              <Button
                onClick={() => {
                  setShowConfirm(false);
                  if (deliveryMode === 'schedule' && scheduledDate && onSchedule) {
                    onSchedule(scheduledDate.toISOString());
                  } else {
                    onSend();
                  }
                }}
                className="bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {deliveryMode === 'schedule' ? (
                  <>
                    <CalendarClock className="h-4 w-4" />
                    {t('scheduleSend.scheduleBroadcast')}
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" />
                    {t('scheduleSend.sendNow')}
                  </>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </div>
      </div>
    </div>
  );
}
