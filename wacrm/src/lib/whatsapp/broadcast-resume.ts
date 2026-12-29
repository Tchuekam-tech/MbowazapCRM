// ============================================================
// Broadcast resume / retry (issue #472).
//
// The dashboard wizard drives its own send loop from the browser tab
// that started the campaign, so closing the tab abandons the campaign
// mid-flight: the remaining recipients stay 'pending' and the
// broadcast sits in 'sending' forever. This module is the recovery —
// and the same machinery answers the reporter's other two asks,
// "reprocess pending" and "reprocess failed".
//
// It deliberately reuses `deliverBroadcast` rather than growing a
// second fan-out loop: same phone-variant retry, same per-recipient
// stamping, same trigger-owned counts.
//
// What it does NOT do is move the *initial* send server-side. The
// wizard still owns that; this makes an abandoned one recoverable.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import { BroadcastError, type BroadcastPlan } from '@/lib/whatsapp/broadcast-core';
import { finalizeBroadcastStatus } from '@/lib/whatsapp/broadcast-finalize';
import { loadOptedOutContactIds } from '@/lib/contacts/opt-out';
import { chunk, fetchAllRows } from '@/lib/supabase/fetch-all';
import { decrypt } from '@/lib/whatsapp/encryption';
import { META_ONLY_MESSAGE, whatsappProvider } from '@/lib/whatsapp/provider';
import { resolveTemplateRow } from '@/lib/whatsapp/template-body';
import { sanitizePhoneForMeta, isValidE164 } from '@/lib/whatsapp/phone-utils';

/** Which recipients a resume pass picks up. */
export type ResumeScope = 'pending' | 'failed' | 'all';

export const RESUME_SCOPES: readonly ResumeScope[] = [
  'pending',
  'failed',
  'all',
];

/**
 * Recipients delivered per resume request. One pass runs inside
 * `after()`, so it is bounded by the host's function timeout — the cap
 * keeps a 5 000-recipient backlog from being one un-completable unit
 * of work. Whatever is left stays 'pending' and the caller is told how
 * many, so the UI can offer Resume again. Matches the public API's
 * per-request recipient cap.
 */
export const RESUME_MAX_PER_REQUEST = 1000;

/**
 * How long a `delivery_locked_at` stamp is honoured before it is read
 * as abandoned. Long enough that a legitimately slow pass is never
 * stolen from, short enough that a crashed one doesn't wedge the
 * campaign until someone touches the database.
 */
export const DELIVERY_LOCK_STALE_MS = 30 * 60 * 1000;

function scopeStatuses(scope: ResumeScope): string[] {
  if (scope === 'pending') return ['pending'];
  if (scope === 'failed') return ['failed'];
  return ['pending', 'failed'];
}

/**
 * Take the delivery lock for a broadcast.
 *
 * One conditional UPDATE, so the claim is atomic: a concurrent caller's
 * WHERE no longer matches and it gets `false`. Returns false when the
 * broadcast doesn't exist on this account, too — the caller treats both
 * as "not yours to run".
 *
 * Also refused while a browser tab is still sending: the wizard's loop
 * renews `delivery_lease_expires_at` (migration 060) as it goes, and the
 * lease lapses a few minutes after the tab stops.
 */
export async function claimBroadcastDelivery(
  db: SupabaseClient,
  accountId: string,
  broadcastId: string,
  now: Date = new Date()
): Promise<boolean> {
  const staleCutoff = new Date(
    now.getTime() - DELIVERY_LOCK_STALE_MS
  ).toISOString();

  const { data, error } = await db
    .from('broadcasts')
    .update({ delivery_locked_at: now.toISOString() })
    .eq('id', broadcastId)
    .eq('account_id', accountId)
    .or(`delivery_locked_at.is.null,delivery_locked_at.lt.${staleCutoff}`)
    .or(
      `delivery_lease_expires_at.is.null,delivery_lease_expires_at.lt.${now.toISOString()}`
    )
    .select('id');

  if (error) {
    console.error('[broadcast-resume] claim failed:', error.message);
    return false;
  }
  return Array.isArray(data) && data.length > 0;
}

/** Release the delivery lock. Best-effort; a stale lock self-expires. */
export async function releaseBroadcastDelivery(
  db: SupabaseClient,
  broadcastId: string
): Promise<void> {
  const { error } = await db
    .from('broadcasts')
    .update({ delivery_locked_at: null })
    .eq('id', broadcastId);
  if (error) {
    console.error('[broadcast-resume] release failed:', error.message);
  }
}

export interface ResumePlan {
  plan: BroadcastPlan;
  /** In-scope recipients left over after the per-request cap. */
  remaining: number;
  /**
   * In-scope rows that can never send because their contact has no
   * usable phone. Stamped 'failed' by {@link planBroadcastResume} so
   * they stop blocking the broadcast's terminal status.
   */
  unsendable: number;
}

interface RecipientContact {
  phone?: string | null;
  account_id?: string;
}

interface RecipientRow {
  id: string;
  contact_id: string | null;
  template_params: unknown;
  contact: RecipientContact | RecipientContact[] | null;
}

/** Supabase renders an embedded to-one join as an object or a 1-array. */
function contactOf(row: RecipientRow): RecipientContact | null {
  return (Array.isArray(row.contact) ? row.contact[0] : row.contact) ?? null;
}

/**
 * Build a {@link BroadcastPlan} for the recipients of an existing
 * broadcast that still need sending.
 *
 * Params come off the recipient rows (frozen at plan time by migration
 * 038) rather than being re-resolved from contact data, so a resume
 * sends what the original pass would have sent even if the contact has
 * been edited since.
 *
 * Throws {@link BroadcastError}; the route maps it.
 */
export async function planBroadcastResume(
  db: SupabaseClient,
  accountId: string,
  broadcastId: string,
  scope: ResumeScope
): Promise<ResumePlan> {
  const { data: broadcast, error: bcError } = await db
    .from('broadcasts')
    .select('id, status, template_name, template_language, audience_filter')
    .eq('id', broadcastId)
    .eq('account_id', accountId)
    .maybeSingle();

  if (bcError || !broadcast) {
    throw new BroadcastError('not_found', 'Broadcast not found', 404);
  }

  const statuses = scopeStatuses(scope);
  let rows: RecipientRow[];
  let optedOut: Set<string>;
  try {
    rows = await fetchAllRows<RecipientRow>((from, to) =>
      db
        .from('broadcast_recipients')
        .select('id, contact_id, template_params, contact:contacts(phone, account_id)')
        .eq('broadcast_id', broadcastId)
        .in('status', statuses)
        // Oldest first, so repeated capped passes chew through the
        // backlog in a stable order instead of re-picking the same slice.
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    );
    optedOut = await loadOptedOutContactIds(db, accountId);
  } catch (err) {
    console.error(
      '[broadcast-resume] recipient load failed:',
      err instanceof Error ? err.message : err
    );
    throw new BroadcastError('internal', 'Failed to load recipients', 500);
  }

  // A recipient who can never be sent to is stamped failed now: leaving
  // it 'pending' would keep the broadcast in 'sending' forever.
  const sendable: { row: RecipientRow; phone: string }[] = [];
  const unsendable = new Map<string, string[]>();
  for (const row of rows) {
    const contact = contactOf(row);
    // The scheduler reads with the service role, so check the contact
    // really belongs to this account before messaging it.
    const phone =
      contact && contact.account_id === accountId
        ? sanitizePhoneForMeta(contact.phone ?? '')
        : '';
    const reason =
      row.contact_id && optedOut.has(row.contact_id)
        ? 'Contact opted out'
        : isValidE164(phone)
          ? null
          : 'No valid phone number on contact';
    if (reason === null) sendable.push({ row, phone });
    else unsendable.set(reason, [...(unsendable.get(reason) ?? []), row.id]);
  }
  let unsendableCount = 0;
  for (const [reason, ids] of unsendable) {
    unsendableCount += ids.length;
    for (const part of chunk(ids)) {
      await db
        .from('broadcast_recipients')
        .update({ status: 'failed', error_message: reason })
        .in('id', part);
    }
  }

  const slice = sendable.slice(0, RESUME_MAX_PER_REQUEST);
  const remaining = sendable.length - slice.length;

  if (slice.length === 0) {
    // Nothing will move this campaign on, so settle its status here.
    if (broadcast.status === 'sending' || broadcast.status === 'scheduled') {
      await finalizeBroadcastStatus(db, broadcastId);
    }
    throw new BroadcastError(
      'nothing_to_resume',
      scope === 'failed'
        ? 'This broadcast has no failed recipients to retry'
        : 'This broadcast has no recipients left to send',
      400
    );
  }

  const { data: config, error: configError } = await db
    .from('whatsapp_config')
    .select('*')
    .eq('account_id', accountId)
    .single();
  if (configError || !config) {
    throw new BroadcastError(
      'whatsapp_not_configured',
      'WhatsApp not configured. Please set up your WhatsApp integration first.',
      400
    );
  }
  // An account that switched to MboWazap can't resume a Meta broadcast:
  // it would message people who never wrote first.
  if (whatsappProvider(config) === 'mbowazap') {
    throw new BroadcastError('meta_only', META_ONLY_MESSAGE, 409);
  }

  const resolvedTemplate = await resolveTemplateRow(
    db,
    accountId,
    broadcast.template_name,
    broadcast.template_language
  );
  if (resolvedTemplate.malformed) {
    throw new BroadcastError(
      'template_malformed',
      'Template row is malformed locally — run "Sync from Meta" in Settings to repair it before resuming.',
      500
    );
  }

  const audienceFilter =
    broadcast.audience_filter && typeof broadcast.audience_filter === 'object'
      ? (broadcast.audience_filter as Record<string, unknown>)
      : null;
  const headerMediaUrl =
    typeof audienceFilter?.headerMediaUrl === 'string' &&
    audienceFilter.headerMediaUrl.trim()
      ? audienceFilter.headerMediaUrl.trim()
      : null;

  const plan: BroadcastPlan = {
    broadcastId,
    templateName: broadcast.template_name,
    templateLanguage: resolvedTemplate.language,
    phoneNumberId: config.phone_number_id,
    accessToken: decrypt(config.access_token),
    templateRow: resolvedTemplate.row,
    ...(headerMediaUrl ? { headerMediaUrl } : {}),
    planned: slice.map(({ row, phone }) => ({
      recipientRowId: row.id,
      phone,
      params: Array.isArray(row.template_params)
        ? row.template_params.filter((p): p is string => typeof p === 'string')
        : [],
    })),
    rejected: 0,
  };

  return { plan, remaining, unsendable: unsendableCount };
}

/**
 * Put the broadcast back into `sending` for the duration of the pass,
 * so the detail page reads as in-flight rather than as a finished
 * campaign that is quietly still working.
 */
export async function markBroadcastSending(
  db: SupabaseClient,
  broadcastId: string
): Promise<void> {
  await db
    .from('broadcasts')
    .update({ status: 'sending', updated_at: new Date().toISOString() })
    .eq('id', broadcastId);
}
