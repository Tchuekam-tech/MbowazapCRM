// The "Send now" fan-out, which runs in the browser tab. Kept free of
// React so its double-send protection can be tested.

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  BATCH_SEND_ATTEMPTS,
  batchRetryDelayMs,
} from '@/lib/broadcast-retry';
import { finalizeBroadcastStatus } from '@/lib/whatsapp/broadcast-finalize';

/**
 * Meta rate-limit buffer. 10 per batch + 1 s pause matches the spec
 * and keeps us comfortably under Meta's per-phone-number messaging
 * rate so a large broadcast never trips the upstream limiter.
 *
 * Note this shape when touching `RATE_LIMITS.broadcast`: a campaign is
 * many calls to `/api/whatsapp/broadcast`, not one. A 1 000-recipient
 * send is ~100 calls over several minutes, and a bucket sized for
 * "one call per campaign" throttles most of it away (issue #472).
 */
export const SEND_BATCH_SIZE = 10;
const SEND_BATCH_DELAY_MS = 1000;

/**
 * How long the campaign stays claimed after the last sign of life. Has
 * to outlast one batch, a 429 wait, and a background tab's throttled
 * timers.
 */
export const DELIVERY_LEASE_SECONDS = 300;

export interface LoopRecipient {
  id: string;
  template_params: unknown;
  contact?: { phone?: string | null } | null;
}

interface BroadcastApiResult {
  phone: string;
  status: 'sent' | 'failed';
  whatsapp_message_id?: string;
  error?: string;
}

export interface SendLoopOptions {
  db: SupabaseClient;
  broadcastId: string;
  recipients: LoopRecipient[];
  templateName: string;
  templateLanguage: string;
  messageParams?: { headerMediaUrl: string };
  /** Fraction of recipients handled, 0–1. */
  onProgress?: (fraction: number) => void;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<unknown>;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Claim or renew this tab's lease. False means a server pass has taken
 * the campaign over. An error keeps sending — a failed heartbeat alone
 * is no reason to abandon the campaign.
 */
export async function holdBroadcastDelivery(
  db: SupabaseClient,
  broadcastId: string,
  seconds = DELIVERY_LEASE_SECONDS,
): Promise<boolean> {
  const { data, error } = await db.rpc('hold_broadcast_delivery', {
    p_broadcast_id: broadcastId,
    p_seconds: seconds,
  });
  if (error) {
    console.warn('[broadcast] could not renew the delivery lease:', error.message);
    return true;
  }
  return data !== false;
}

export async function runBroadcastSendLoop({
  db,
  broadcastId,
  recipients,
  templateName,
  templateLanguage,
  messageParams,
  onProgress,
  fetchImpl = fetch,
  sleep = wait,
}: SendLoopOptions): Promise<void> {
  const record = (id: string, patch: Record<string, unknown>) =>
    db.from('broadcast_recipients').update(patch).eq('id', id);

  try {
    for (let i = 0; i < recipients.length; i += SEND_BATCH_SIZE) {
      if (!(await holdBroadcastDelivery(db, broadcastId))) return;

      // Re-read which rows are still unsent: a Resume that ran while
      // this tab was asleep has already handled the others.
      const window = recipients.slice(i, i + SEND_BATCH_SIZE);
      const { data: open, error: openError } = await db
        .from('broadcast_recipients')
        .select('id')
        .in(
          'id',
          window.map((r) => r.id),
        )
        .eq('status', 'pending');
      // Unknown state: leave these 'pending' for Resume rather than
      // risk messaging them twice.
      if (openError) continue;
      const openIds = new Set((open ?? []).map((r: { id: string }) => r.id));
      const batch = window.filter((r) => openIds.has(r.id));

      const apiRecipients = batch
        .filter((r) => r.contact?.phone)
        .map((r) => ({
          phone: r.contact!.phone as string,
          // Read back off the row rather than re-resolved, so this
          // pass and any later resume send identical params.
          params: Array.isArray(r.template_params) ? r.template_params : [],
          ...(messageParams ? { messageParams } : {}),
        }));

      const resultsByPhone = new Map<string, BroadcastApiResult>();
      let batchError: string | null = null;

      if (apiRecipients.length > 0) {
        try {
          // Send the batch, waiting out a 429 rather than writing the
          // whole batch off as failed. Only 429 is replayed — see
          // batchRetryDelayMs for why nothing else can be.
          let data: { error?: string; results?: BroadcastApiResult[] } = {};
          for (let attempt = 1; ; attempt++) {
            const res = await fetchImpl('/api/whatsapp/broadcast', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                recipients: apiRecipients,
                template_name: templateName,
                template_language: templateLanguage,
              }),
            });

            data = await res.json().catch(() => ({}));
            if (res.ok) break;

            const retryIn =
              attempt < BATCH_SEND_ATTEMPTS
                ? batchRetryDelayMs(res.status, res.headers.get('Retry-After'))
                : null;
            if (retryIn === null) {
              throw new Error(data.error || 'Broadcast API request failed');
            }
            await sleep(retryIn);
            if (!(await holdBroadcastDelivery(db, broadcastId))) return;
          }
          for (const r of data.results ?? []) resultsByPhone.set(r.phone, r);
        } catch (err) {
          batchError = err instanceof Error ? err.message : 'Unknown error';
        }
      }

      for (const recipient of batch) {
        const phone = recipient.contact?.phone;
        const result = phone ? resultsByPhone.get(phone) : undefined;

        if (result?.status === 'sent') {
          await record(recipient.id, {
            status: 'sent',
            sent_at: new Date().toISOString(),
            whatsapp_message_id: result.whatsapp_message_id ?? null,
            error_message: null,
          });
        } else {
          await record(recipient.id, {
            status: 'failed',
            error_message: !phone
              ? 'No phone number on contact'
              : (result?.error ?? batchError ?? 'Unknown error'),
          });
        }
      }

      onProgress?.((i + window.length) / recipients.length);

      if (i + SEND_BATCH_SIZE < recipients.length) {
        await sleep(SEND_BATCH_DELAY_MS);
      }
    }

    // Writes nothing while any recipient is still pending.
    await finalizeBroadcastStatus(db, broadcastId);
  } finally {
    await holdBroadcastDelivery(db, broadcastId, 0);
  }
}
