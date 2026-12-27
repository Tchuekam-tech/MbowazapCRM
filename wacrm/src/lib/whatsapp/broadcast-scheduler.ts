import type { SupabaseClient } from '@supabase/supabase-js';

import { BroadcastError, deliverBroadcast } from '@/lib/whatsapp/broadcast-core';
import {
  claimBroadcastDelivery,
  markBroadcastSending,
  planBroadcastResume,
  releaseBroadcastDelivery,
} from '@/lib/whatsapp/broadcast-resume';

export interface ScheduledBroadcastSweepResult {
  checked: number;
  processed: number;
  failed: number;
  skippedLocked: number;
}

interface DueBroadcastRow {
  id: string;
  account_id: string;
  scheduled_at: string;
}

/**
 * Sweep `broadcasts` where `status = 'scheduled'` and `scheduled_at <= now`
 * and deliver each due campaign via the shared Meta broadcast delivery engine.
 *
 * Uses `claimBroadcastDelivery` (atomic `delivery_locked_at` update) so
 * overlapping cron invocations never double-send a campaign.
 */
export async function processDueScheduledBroadcasts(
  db: SupabaseClient,
  maxCampaigns = 3,
  now: Date = new Date()
): Promise<ScheduledBroadcastSweepResult> {
  const { data: dueRows, error } = await db
    .from('broadcasts')
    .select('id, account_id, scheduled_at')
    .eq('status', 'scheduled')
    .not('scheduled_at', 'is', null)
    .lte('scheduled_at', now.toISOString())
    .order('scheduled_at', { ascending: true })
    .limit(maxCampaigns);

  if (error) {
    throw new Error(`Failed to query scheduled broadcasts: ${error.message}`);
  }

  const rows = (dueRows ?? []) as DueBroadcastRow[];
  const summary: ScheduledBroadcastSweepResult = {
    checked: rows.length,
    processed: 0,
    failed: 0,
    skippedLocked: 0,
  };

  for (const row of rows) {
    const claimed = await claimBroadcastDelivery(db, row.account_id, row.id, now);
    if (!claimed) {
      summary.skippedLocked += 1;
      continue;
    }

    try {
      const { plan } = await planBroadcastResume(
        db,
        row.account_id,
        row.id,
        'pending'
      );
      await markBroadcastSending(db, row.id);
      await deliverBroadcast(db, plan);
      summary.processed += 1;
    } catch (err) {
      summary.failed += 1;
      // Terminal planning failures (no recipients, Meta not configured,
      // MboWazap account, malformed template) must leave 'scheduled' so
      // the cron sweep doesn't spin on the same broken campaign forever.
      const isTerminal =
        err instanceof BroadcastError &&
        ['nothing_to_resume', 'whatsapp_not_configured', 'meta_only', 'template_malformed'].includes(
          err.code
        );
      if (isTerminal) {
        await db
          .from('broadcasts')
          .update({
            status: 'failed',
            updated_at: new Date().toISOString(),
          })
          .eq('id', row.id);
      }
      console.error(
        `[broadcast-scheduler] Failed scheduled broadcast ${row.id}:`,
        err instanceof Error ? err.message : err
      );
    } finally {
      await releaseBroadcastDelivery(db, row.id);
    }
  }

  return summary;
}
