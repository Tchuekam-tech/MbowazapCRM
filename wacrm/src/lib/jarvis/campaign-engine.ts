// ============================================================
// Jarvis Personalized WhatsApp Outreach Campaign Engine
//
// Executes human-paced, personalized WhatsApp campaigns with:
//   - Random inter-message delays strictly within [minDelay, maxDelay]
//   - Realistic WhatsApp "typing…" simulation before delivery
//   - Contact + Conversation + Message persistence so every sent
//     outreach thread appears live in the CRM Inbox
//   - Atomic DB leasing across cron, server background runner, and
//     client polling so zero duplicate messages can ever go out
//   - Automatic Pause on WhatsApp session disconnect (preserving
//     remaining recipients) vs per-recipient failure isolation for
//     non-WhatsApp landline numbers
//   - Transparent fallback to `jarvis_actions` JSONB if migration 054
//     (`jarvis_campaigns`) has not been applied to Supabase yet
// ============================================================

import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin, hasServiceRoleKey } from '@/lib/flows/admin-client';
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe';
import { isContactOptedOut } from '@/lib/contacts/opt-out';
import { fetchAllRows } from '@/lib/supabase/fetch-all';
import { findOrCreateConversation } from '@/lib/whatsapp/inbound/conversations';
import {
  loadTransport,
  SendMessageError,
} from '@/lib/whatsapp/transport';
import {
  isRecipientNotAllowedError,
  phoneVariants,
} from '@/lib/whatsapp/phone-utils';
import {
  loadAccountTypingConfig,
  simulateHumanTyping,
} from '@/lib/ai/typing-simulator';
import { isWithinQuietHours, nextAllowedSendTime } from '@/lib/marketing/drip-engine';
import {
  normalizeAndPersonalizeTemplate,
  renderCampaignMessage,
  type ParsedCampaignContact,
} from './campaign-parser';
import type {
  JarvisCampaignRecipientRecord,
  JarvisCampaignRecord,
  JarvisCampaignSkippedContact,
  JarvisCampaignStatus,
} from '@/types/jarvis';

// Longer than one delivery can take (typing, then a send that runs into the
// bridge's timeout), or a second worker starts while the first still sends.
const LEASE_DURATION_MS = 120_000;
/** Pause before a campaign whose step threw is tried again. */
const ERROR_BACKOFF_MS = 60_000;
const FALLBACK_ACTION_MARKER = '__jarvis_outreach_campaign_v1';

interface FallbackCampaignPayload {
  [FALLBACK_ACTION_MARKER]: true;
  campaign: JarvisCampaignRecord;
  lease_until: string | null;
  recipients: JarvisCampaignRecipientRecord[];
}

function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: string }).code || '');
  const msg = String((err as { message?: string; details?: string }).message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    /jarvis_campaigns|jarvis_campaign_recipients|schema cache/i.test(msg)
  );
}

function isTransportConnectionFailure(err: unknown): boolean {
  if (err instanceof SendMessageError) {
    return (
      err.code === 'whatsapp_not_configured' ||
      err.code === 'mbowazap_not_connected' ||
      err.code === 'mbowazap_session_not_connected' ||
      err.code === 'mbowazap_network_error' ||
      err.code === 'mbowazap_unauthorized' ||
      err.code === 'mbowazap_bridge_not_configured' ||
      err.code === 'mbowazap_not_configured'
    );
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /not connected to WhatsApp|Could not reach TchuekBot|WhatsApp not configured|circuit breaker open/i.test(
    msg
  );
}

/** No answer in time: the gateway may still have delivered the message. */
function isDeliveryUnknown(err: unknown): boolean {
  return err instanceof SendMessageError && err.code === 'mbowazap_timeout';
}

export function computeRandomDelayMs(
  minDelaySeconds: number,
  maxDelaySeconds: number,
  random: () => number = Math.random
): number {
  const minMs = Math.max(1000, Math.round(Math.min(minDelaySeconds, maxDelaySeconds) * 1000));
  const maxMs = Math.max(minMs, Math.round(Math.max(minDelaySeconds, maxDelaySeconds) * 1000));
  if (maxMs === minMs) return minMs;
  const r = Math.max(0, Math.min(1, random()));
  return Math.round(minMs + r * (maxMs - minMs));
}

async function resolveAccountOwnerUserId(
  db: SupabaseClient,
  accountId: string,
  fallbackUserId?: string | null
): Promise<string> {
  if (fallbackUserId) return fallbackUserId;
  const { data: acc } = await db
    .from('accounts')
    .select('owner_user_id')
    .eq('id', accountId)
    .maybeSingle();
  const owner = (acc as { owner_user_id?: string } | null)?.owner_user_id;
  if (owner) return owner;

  const { data: prof } = await db
    .from('profiles')
    .select('user_id')
    .eq('account_id', accountId)
    .limit(1)
    .maybeSingle();
  const uid = (prof as { user_id?: string } | null)?.user_id;
  if (!uid) throw new Error('Could not resolve an account user for contact creation');
  return uid;
}

/**
 * Checks whether WhatsApp is connected and ready to send for this account.
 */
export async function checkWhatsAppSendReadiness(
  db: SupabaseClient,
  accountId: string
): Promise<{ ready: boolean; provider: 'meta' | 'mbowazap' | null; reason?: string; defaultCountryCode?: string | null }> {
  const { data: cfg } = await db
    .from('whatsapp_config')
    .select('provider, status, mbowazap_session, mbowazap_state, phone_number_id, display_phone_number')
    .eq('account_id', accountId)
    .maybeSingle();

  if (!cfg) {
    return {
      ready: false,
      provider: null,
      reason: 'WhatsApp is not configured yet. Connect WhatsApp in Settings → MboWazap or WhatsApp Cloud API.',
    };
  }

  const provider = cfg.provider === 'mbowazap' ? 'mbowazap' : 'meta';
  const phoneHint = String(cfg.mbowazap_session || cfg.display_phone_number || '').replace(/\D/g, '');
  let defaultCountryCode: string | null = null;
  for (const cc of ['237', '225', '221', '241', '242', '243', '234', '33', '32', '1']) {
    if (phoneHint.startsWith(cc)) {
      defaultCountryCode = cc;
      break;
    }
  }

  if (provider === 'mbowazap') {
    if (!cfg.mbowazap_session) {
      return {
        ready: false,
        provider,
        defaultCountryCode,
        reason: 'MboWazap has no paired number yet. Pair your WhatsApp in Settings → MboWazap.',
      };
    }
    if (cfg.mbowazap_state && cfg.mbowazap_state !== 'connected') {
      return {
        ready: false,
        provider,
        defaultCountryCode,
        reason: `MboWazap session (${cfg.mbowazap_session}) is currently ${cfg.mbowazap_state}. Make sure your phone is linked in Settings → MboWazap.`,
      };
    }
  } else if (!cfg.phone_number_id) {
    return {
      ready: false,
      provider,
      defaultCountryCode,
      reason: 'WhatsApp Cloud API phone_number_id is missing in Settings → WhatsApp.',
    };
  }

  return { ready: true, provider, defaultCountryCode };
}

function hydrateCampaignView(
  campaign: JarvisCampaignRecord,
  recipients: JarvisCampaignRecipientRecord[]
): JarvisCampaignRecord {
  const sorted = [...recipients].sort((a, b) => a.position - b.position);
  const pending = sorted.filter((r) => r.status === 'pending' || r.status === 'sending');
  const firstSampleTarget = pending[0] ?? sorted[0] ?? {
    recipient_name: 'Hôtel Le Best',
    phone: '237670000000',
    company: 'Hôtel Le Best',
  };
  const samplePreview = renderCampaignMessage(campaign.message_template, {
    name: firstSampleTarget.recipient_name,
    phone: firstSampleTarget.phone,
    company: firstSampleTarget.company,
  });

  const recent = [...sorted]
    .filter((r) => r.status !== 'pending')
    .sort((a, b) => (b.sent_at || b.created_at).localeCompare(a.sent_at || a.created_at))
    .slice(0, 8);

  return {
    ...campaign,
    pending_count: pending.length,
    next_recipient_name: pending[0]?.recipient_name ?? null,
    sample_preview: samplePreview,
    recent_recipients: recent,
  };
}

// ============================================================
// Fallback Store (`jarvis_actions` JSONB when migration 054 is not run yet)
// ============================================================

async function loadFallbackActionRows(
  db: SupabaseClient,
  accountId: string,
  limit = 15
): Promise<Array<{ actionId: string; data: FallbackCampaignPayload }>> {
  const { data } = await db
    .from('jarvis_actions')
    .select('id, payload, created_at')
    .eq('account_id', accountId)
    .eq('action_type', 'send_whatsapp_followup')
    .order('created_at', { ascending: false })
    .limit(limit * 4);

  const out: Array<{ actionId: string; data: FallbackCampaignPayload }> = [];
  for (const row of data ?? []) {
    const p = row.payload as Record<string, unknown> | null;
    if (p && p[FALLBACK_ACTION_MARKER] === true && p.campaign && Array.isArray(p.recipients)) {
      out.push({
        actionId: row.id as string,
        data: p as unknown as FallbackCampaignPayload,
      });
      if (out.length >= limit) break;
    }
  }
  return out;
}

async function saveFallbackCampaignState(
  db: SupabaseClient,
  accountId: string,
  actionId: string,
  state: FallbackCampaignPayload
): Promise<void> {
  const actionStatus =
    state.campaign.status === 'completed'
      ? 'executed'
      : state.campaign.status === 'cancelled'
        ? 'rejected'
        : state.campaign.status === 'failed'
          ? 'failed'
          : 'approved';

  await db
    .from('jarvis_actions')
    .update({
      status: actionStatus,
      title: `[Campaign] ${state.campaign.name} (${state.campaign.sent_count}/${state.campaign.total_recipients} sent)`,
      reasoning: `Status: ${state.campaign.status.toUpperCase()} · Pacing: ${state.campaign.min_delay_seconds}–${state.campaign.max_delay_seconds}s random delay`,
      payload: state as unknown as Record<string, unknown>,
      result: {
        campaignId: state.campaign.id,
        status: state.campaign.status,
        sentCount: state.campaign.sent_count,
        failedCount: state.campaign.failed_count,
        totalRecipients: state.campaign.total_recipients,
      },
      error_message: state.campaign.last_error,
      executed_at: state.campaign.completed_at ?? state.campaign.last_sent_at,
    })
    .eq('id', actionId)
    .eq('account_id', accountId);
}

// ============================================================
// Public Campaign CRUD & Lifecycle API
// ============================================================

export interface CreateJarvisCampaignInput {
  accountId: string;
  userId: string | null;
  name: string;
  messageTemplate: string;
  contacts: ParsedCampaignContact[];
  skippedInvalid?: JarvisCampaignSkippedContact[];
  minDelaySeconds?: number;
  maxDelaySeconds?: number;
  simulateTyping?: boolean;
  respectQuietHours?: boolean;
  autoStart?: boolean;
  personalizeWithName?: boolean;
}

export async function createJarvisCampaign(
  db: SupabaseClient,
  input: CreateJarvisCampaignInput
): Promise<JarvisCampaignRecord> {
  const cleanTemplate = normalizeAndPersonalizeTemplate(input.messageTemplate, {
    personalizeWithName: input.personalizeWithName !== false,
  });
  if (!cleanTemplate) {
    throw new Error('Campaign message template cannot be empty');
  }
  if (input.contacts.length === 0) {
    throw new Error('No valid WhatsApp phone numbers found for this campaign');
  }

  const minDelay = Math.max(1, Math.min(3600, Math.round(input.minDelaySeconds ?? 5)));
  const maxDelay = Math.max(minDelay, Math.min(3600, Math.round(input.maxDelaySeconds ?? 20)));
  const nowIso = new Date().toISOString();
  const status: JarvisCampaignStatus = input.autoStart ? 'running' : 'draft';
  const skipped = input.skippedInvalid ?? [];

  const { data: insertedCampaign, error: campErr } = await db
    .from('jarvis_campaigns')
    .insert({
      account_id: input.accountId,
      created_by: input.userId,
      name: input.name.trim().slice(0, 140) || 'Jarvis Outreach Campaign',
      status,
      message_template: cleanTemplate,
      min_delay_seconds: minDelay,
      max_delay_seconds: maxDelay,
      simulate_typing: input.simulateTyping !== false,
      respect_quiet_hours: Boolean(input.respectQuietHours),
      total_recipients: input.contacts.length,
      sent_count: 0,
      failed_count: 0,
      replied_count: 0,
      skipped_invalid_count: skipped.length,
      skipped_details: skipped,
      next_send_at: input.autoStart ? nowIso : null,
      started_at: input.autoStart ? nowIso : null,
    })
    .select('*')
    .single();

  if (campErr && isMissingTableError(campErr)) {
    // Fallback to jarvis_actions JSONB store when migration 054 is not applied yet
    const campaignId = randomUUID();
    const recipients: JarvisCampaignRecipientRecord[] = input.contacts.map((c, idx) => ({
      id: randomUUID(),
      campaign_id: campaignId,
      account_id: input.accountId,
      contact_id: null,
      conversation_id: null,
      recipient_name: c.name,
      phone: c.phone,
      company: c.company ?? c.name ?? null,
      rendered_message: null,
      position: idx,
      status: 'pending',
      whatsapp_message_id: null,
      error_message: null,
      sent_at: null,
      replied_at: null,
      created_at: nowIso,
    }));

    const campaign: JarvisCampaignRecord = {
      id: campaignId,
      account_id: input.accountId,
      created_by: input.userId,
      name: input.name.trim().slice(0, 140) || 'Jarvis Outreach Campaign',
      status,
      message_template: cleanTemplate,
      min_delay_seconds: minDelay,
      max_delay_seconds: maxDelay,
      simulate_typing: input.simulateTyping !== false,
      respect_quiet_hours: Boolean(input.respectQuietHours),
      total_recipients: recipients.length,
      sent_count: 0,
      failed_count: 0,
      replied_count: 0,
      skipped_invalid_count: skipped.length,
      skipped_details: skipped,
      next_send_at: input.autoStart ? nowIso : null,
      last_sent_at: null,
      started_at: input.autoStart ? nowIso : null,
      paused_at: null,
      completed_at: null,
      last_error: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const fallbackPayload: FallbackCampaignPayload = {
      [FALLBACK_ACTION_MARKER]: true,
      campaign,
      lease_until: null,
      recipients,
    };

    const { data: actRow, error: actErr } = await db
      .from('jarvis_actions')
      .insert({
        id: campaignId,
        account_id: input.accountId,
        action_type: 'send_whatsapp_followup',
        status: 'approved',
        priority: 'high',
        title: `[Campaign] ${campaign.name} (0/${campaign.total_recipients} sent)`,
        reasoning: `Status: ${campaign.status.toUpperCase()} · Pacing: ${minDelay}–${maxDelay}s random delay`,
        payload: fallbackPayload as unknown as Record<string, unknown>,
      })
      .select('id')
      .single();

    if (actErr || !actRow) {
      throw new Error(actErr?.message || 'Failed to persist campaign');
    }

    if (input.autoStart) {
      kickInProcessCampaignRunner(input.accountId);
    }
    return hydrateCampaignView(campaign, recipients);
  }

  if (campErr || !insertedCampaign) {
    throw new Error(campErr?.message || 'Failed to create Jarvis campaign');
  }

  const recipientRows = input.contacts.map((c, idx) => ({
    campaign_id: insertedCampaign.id,
    account_id: input.accountId,
    recipient_name: c.name,
    phone: c.phone,
    company: c.company ?? c.name ?? null,
    position: idx,
    status: 'pending' as const,
  }));

  // Insert in chunks of 250 to handle large lists smoothly
  const insertedRecipients: JarvisCampaignRecipientRecord[] = [];
  for (let i = 0; i < recipientRows.length; i += 250) {
    const chunk = recipientRows.slice(i, i + 250);
    const { data: recData, error: recErr } = await db
      .from('jarvis_campaign_recipients')
      .upsert(chunk, { onConflict: 'campaign_id,phone', ignoreDuplicates: true })
      .select('*');
    if (recErr) {
      throw new Error(`Failed to queue campaign recipients: ${recErr.message}`);
    }
    if (recData) {
      insertedRecipients.push(...(recData as JarvisCampaignRecipientRecord[]));
    }
  }

  if (input.autoStart) {
    kickInProcessCampaignRunner(input.accountId);
  }

  return hydrateCampaignView(insertedCampaign as JarvisCampaignRecord, insertedRecipients);
}

function loadRecipients(
  db: SupabaseClient,
  campaignIds: string[]
): Promise<JarvisCampaignRecipientRecord[]> {
  return fetchAllRows<JarvisCampaignRecipientRecord>((from, to) =>
    db
      .from('jarvis_campaign_recipients')
      .select('*')
      .in('campaign_id', campaignIds)
      .order('id')
      .range(from, to)
  );
}

export async function listJarvisCampaigns(
  db: SupabaseClient,
  accountId: string,
  limit = 10
): Promise<JarvisCampaignRecord[]> {
  const { data: rows, error } = await db
    .from('jarvis_campaigns')
    .select('*')
    .eq('account_id', accountId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    if (isMissingTableError(error)) {
      const fb = await loadFallbackActionRows(db, accountId, limit);
      return fb.map((item) => hydrateCampaignView(item.data.campaign, item.data.recipients));
    }
    return [];
  }

  const campaigns = (rows ?? []) as JarvisCampaignRecord[];
  if (campaigns.length === 0) return [];

  // Pending counts and the next name are worked out from these rows, so a
  // long campaign has to be read whole.
  const allRecips = await loadRecipients(
    db,
    campaigns.map((c) => c.id)
  );

  const byCampaign = new Map<string, JarvisCampaignRecipientRecord[]>();
  for (const r of allRecips) {
    const arr = byCampaign.get(r.campaign_id) ?? [];
    arr.push(r);
    byCampaign.set(r.campaign_id, arr);
  }

  return campaigns.map((c) => hydrateCampaignView(c, byCampaign.get(c.id) ?? []));
}

export async function updateJarvisCampaign(
  db: SupabaseClient,
  accountId: string,
  campaignId: string,
  patch: {
    action?: 'start' | 'resume' | 'pause' | 'cancel';
    messageTemplate?: string;
    personalizeWithName?: boolean;
    minDelaySeconds?: number;
    maxDelaySeconds?: number;
    name?: string;
  }
): Promise<JarvisCampaignRecord> {
  const nowIso = new Date().toISOString();

  const { data: existing, error: fetchErr } = await db
    .from('jarvis_campaigns')
    .select('*')
    .eq('id', campaignId)
    .eq('account_id', accountId)
    .maybeSingle();

  if (fetchErr && isMissingTableError(fetchErr)) {
    const fbList = await loadFallbackActionRows(db, accountId, 30);
    const found = fbList.find((x) => x.data.campaign.id === campaignId || x.actionId === campaignId);
    if (!found) throw new Error('Campaign not found');

    const next = { ...found.data.campaign, updated_at: nowIso };
    if (typeof patch.name === 'string' && patch.name.trim()) {
      next.name = patch.name.trim().slice(0, 140);
    }
    if (typeof patch.messageTemplate === 'string' && patch.messageTemplate.trim()) {
      next.message_template = normalizeAndPersonalizeTemplate(patch.messageTemplate, {
        personalizeWithName: patch.personalizeWithName !== false,
      });
      for (const r of found.data.recipients) {
        if (r.status === 'pending') r.rendered_message = null;
      }
    }
    if (patch.minDelaySeconds !== undefined || patch.maxDelaySeconds !== undefined) {
      const minS = Math.max(1, Math.min(3600, Math.round(patch.minDelaySeconds ?? next.min_delay_seconds)));
      const maxS = Math.max(minS, Math.min(3600, Math.round(patch.maxDelaySeconds ?? next.max_delay_seconds)));
      next.min_delay_seconds = minS;
      next.max_delay_seconds = maxS;
    }

    if (patch.action === 'pause') {
      next.status = 'paused';
      next.paused_at = nowIso;
      next.next_send_at = null;
      found.data.lease_until = null;
    } else if (patch.action === 'cancel') {
      next.status = 'cancelled';
      next.completed_at = nowIso;
      next.next_send_at = null;
      found.data.lease_until = null;
    } else if (patch.action === 'start' || patch.action === 'resume') {
      const hasPending = found.data.recipients.some((r) => r.status === 'pending');
      if (!hasPending) {
        next.status = 'completed';
        next.completed_at = nowIso;
      } else {
        next.status = 'running';
        next.started_at = next.started_at ?? nowIso;
        next.paused_at = null;
        next.last_error = null;
        next.next_send_at = nowIso;
        found.data.lease_until = null;
      }
    }

    found.data.campaign = next;
    await saveFallbackCampaignState(db, accountId, found.actionId, found.data);
    if (next.status === 'running') {
      kickInProcessCampaignRunner(accountId);
    }
    return hydrateCampaignView(next, found.data.recipients);
  }

  if (fetchErr || !existing) {
    throw new Error('Campaign not found');
  }

  const cur = existing as JarvisCampaignRecord;
  const dbPatch: Record<string, unknown> = { updated_at: nowIso };

  if (typeof patch.name === 'string' && patch.name.trim()) {
    dbPatch.name = patch.name.trim().slice(0, 140);
  }

  if (typeof patch.messageTemplate === 'string' && patch.messageTemplate.trim()) {
    dbPatch.message_template = normalizeAndPersonalizeTemplate(patch.messageTemplate, {
      personalizeWithName: patch.personalizeWithName !== false,
    });
    await db
      .from('jarvis_campaign_recipients')
      .update({ rendered_message: null })
      .eq('campaign_id', campaignId)
      .eq('status', 'pending');
  }

  if (patch.minDelaySeconds !== undefined || patch.maxDelaySeconds !== undefined) {
    const minS = Math.max(1, Math.min(3600, Math.round(patch.minDelaySeconds ?? cur.min_delay_seconds)));
    const maxS = Math.max(minS, Math.min(3600, Math.round(patch.maxDelaySeconds ?? cur.max_delay_seconds)));
    dbPatch.min_delay_seconds = minS;
    dbPatch.max_delay_seconds = maxS;
  }

  if (patch.action === 'pause') {
    dbPatch.status = 'paused';
    dbPatch.paused_at = nowIso;
    dbPatch.next_send_at = null;
  } else if (patch.action === 'cancel') {
    dbPatch.status = 'cancelled';
    dbPatch.completed_at = nowIso;
    dbPatch.next_send_at = null;
  } else if (patch.action === 'start' || patch.action === 'resume') {
    // The lease and any 'sending' row belong to whoever is mid-send; the
    // next worker to get the lease settles what a crash left behind.
    const { count: pendingCount, error: countErr } = await db
      .from('jarvis_campaign_recipients')
      .select('id', { count: 'exact', head: true })
      .eq('campaign_id', campaignId)
      .in('status', ['pending', 'sending']);
    if (countErr) throw new Error(countErr.message);

    if (!pendingCount) {
      dbPatch.status = 'completed';
      dbPatch.completed_at = nowIso;
      dbPatch.next_send_at = null;
    } else {
      dbPatch.status = 'running';
      dbPatch.started_at = cur.started_at ?? nowIso;
      dbPatch.paused_at = null;
      dbPatch.last_error = null;
      dbPatch.next_send_at = nowIso;
    }
  }

  const { data: updated, error: updErr } = await db
    .from('jarvis_campaigns')
    .update(dbPatch)
    .eq('id', campaignId)
    .eq('account_id', accountId)
    .select('*')
    .single();

  if (updErr || !updated) {
    throw new Error(updErr?.message || 'Failed to update campaign');
  }

  const recips = await loadRecipients(db, [campaignId]);

  if ((updated as JarvisCampaignRecord).status === 'running') {
    kickInProcessCampaignRunner(accountId);
  }

  return hydrateCampaignView(
    updated as JarvisCampaignRecord,
    recips
  );
}

// ============================================================
// Core Single-Recipient Delivery Helper (Shared by SQL & Fallback)
// ============================================================

async function deliverSingleCampaignRecipient(
  db: SupabaseClient,
  campaign: JarvisCampaignRecord,
  recipient: {
    recipient_name: string;
    phone: string;
    company: string | null;
  }
): Promise<{
  /** `unknown`: may have been delivered. Never retried, and the campaign pauses. */
  outcome: 'sent' | 'failed' | 'skipped' | 'pause_campaign' | 'unknown';
  contactId?: string;
  conversationId?: string;
  whatsappMessageId?: string;
  renderedMessage?: string;
  errorMessage?: string;
}> {
  const ownerUserId = await resolveAccountOwnerUserId(db, campaign.account_id, campaign.created_by);

  // 1. Find or create Contact in CRM
  let contactId: string;
  let contactName = recipient.recipient_name.trim() || `+${recipient.phone}`;
  let contactCompany = recipient.company;
  let contactRow: Record<string, unknown> | null = null;

  const existingContact = await findExistingContact(db, campaign.account_id, recipient.phone);
  if (existingContact) {
    contactId = existingContact.id;
    contactRow = existingContact as Record<string, unknown>;
    const existingName = String(existingContact.name || '').trim();
    if (
      recipient.recipient_name.trim() &&
      (!existingName || /^\+?\d+$/.test(existingName))
    ) {
      await db
        .from('contacts')
        .update({ name: recipient.recipient_name.trim(), updated_at: new Date().toISOString() })
        .eq('id', contactId);
      contactName = recipient.recipient_name.trim();
    } else if (existingName) {
      contactName = existingName;
    }
  } else {
    const { data: created, error: createErr } = await db
      .from('contacts')
      .insert({
        account_id: campaign.account_id,
        user_id: ownerUserId,
        phone: recipient.phone,
        name: contactName,
        company: recipient.company || null,
        utm_source: 'jarvis-campaign',
        utm_medium: 'whatsapp',
        utm_campaign: campaign.name.slice(0, 80),
      })
      .select('*')
      .single();

    if (createErr || !created) {
      if (isUniqueViolation(createErr)) {
        const raced = await findExistingContact(db, campaign.account_id, recipient.phone);
        if (!raced) {
          return { outcome: 'failed', errorMessage: 'Failed to resolve duplicate contact' };
        }
        contactId = raced.id;
        contactRow = raced as Record<string, unknown>;
      } else {
        return {
          outcome: 'failed',
          errorMessage: createErr?.message || 'Failed to create contact',
        };
      }
    } else {
      contactId = created.id as string;
      contactRow = created as Record<string, unknown>;
    }
  }

  // 2. Check opt-out tags before sending
  if (await isContactOptedOut(db, contactId)) {
    return {
      outcome: 'skipped',
      contactId,
      errorMessage: 'Skipped: contact opted out',
    };
  }

  // 3. Render personalized message
  if (!contactCompany && contactRow?.company) {
    contactCompany = String(contactRow.company);
  }
  const rendered = renderCampaignMessage(campaign.message_template, {
    name: recipient.recipient_name || contactName,
    phone: recipient.phone,
    company: contactCompany,
  });

  // 4. Load WhatsApp transport with explicit proactive outreach opt-in
  let transport;
  try {
    transport = await loadTransport(db, campaign.account_id, {
      allowProactiveOutreach: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { outcome: 'pause_campaign', errorMessage: msg };
  }

  const target = transport.resolveTarget({
    phone: recipient.phone,
    wa_lid: (contactRow?.wa_lid as string | null) ?? null,
    wa_user_id: (contactRow?.wa_user_id as string | null) ?? null,
  });
  if (!target) {
    return {
      outcome: 'failed',
      contactId,
      errorMessage: `Invalid WhatsApp phone format (${recipient.phone})`,
    };
  }

  // 5. Ensure conversation exists ONLY right before sending, or clean up if not on WhatsApp
  const opened = await findOrCreateConversation(
    db,
    campaign.account_id,
    ownerUserId,
    contactId
  );
  if (!opened) {
    return { outcome: 'failed', contactId, errorMessage: 'Could not open CRM conversation' };
  }
  const conversationId = opened.conversation.id as string;

  // 6. Simulate realistic human typing bounded cleanly inside the campaign delay budget
  if (campaign.simulate_typing) {
    const accountTypingCfg = await loadAccountTypingConfig(db, campaign.account_id);
    const boundedMaxMs = Math.max(
      900,
      Math.min(accountTypingCfg.maxMs, Math.round(campaign.max_delay_seconds * 350), 4200)
    );
    const boundedMinMs = Math.min(accountTypingCfg.minMs, boundedMaxMs);
    await simulateHumanTyping({
      transport,
      to: target.target,
      conversationId,
      text: rendered,
      config: {
        ...accountTypingCfg,
        minMs: boundedMinMs,
        maxMs: boundedMaxMs,
      },
    });
  }

  // 7. Dispatch via transport (with Meta variant retry when applicable)
  let waMessageId = '';
  let workingPhone = target.target;
  try {
    const variants =
      target.isPhone && transport.provider === 'meta'
        ? phoneVariants(target.target)
        : [target.target];
    let lastErr: unknown = null;
    for (const variant of variants) {
      try {
        const res = await transport.sendText({
          to: variant,
          text: rendered,
          origin: 'automation',
          conversationId,
        });
        waMessageId = res.messageId;
        workingPhone = variant;
        lastErr = null;
        break;
      } catch (err) {
        const em = err instanceof Error ? err.message : String(err);
        if (!isRecipientNotAllowedError(em)) throw err;
        lastErr = err;
      }
    }
    if (lastErr) throw lastErr;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (isDeliveryUnknown(err)) {
      return {
        outcome: 'unknown',
        contactId,
        renderedMessage: rendered,
        errorMessage: `WhatsApp did not confirm in time; the message may have been delivered, so it is not sent again. (${msg.slice(0, 300)})`,
      };
    }
    // If conversation was newly created solely for this failed cold outreach (e.g. landline not on WhatsApp),
    // remove the empty conversation so Inbox stays clean and free of empty failed threads.
    if (opened.created) {
      await db.from('conversations').delete().eq('id', conversationId);
    }
    if (isTransportConnectionFailure(err)) {
      return {
        outcome: 'pause_campaign',
        contactId,
        errorMessage: msg,
      };
    }
    return {
      outcome: 'failed',
      contactId,
      renderedMessage: rendered,
      errorMessage: msg.slice(0, 400),
    };
  }

  if (target.isPhone && workingPhone !== recipient.phone) {
    await db.from('contacts').update({ phone: workingPhone }).eq('id', contactId);
  }

  // 8. Persist sent message & update conversation preview so Inbox updates in real time!
  const sentIso = new Date().toISOString();
  await db.from('messages').insert({
    conversation_id: conversationId,
    sender_type: 'bot',
    content_type: 'text',
    content_text: rendered,
    message_id: waMessageId,
    status: 'sent',
    ai_generated: true,
  });

  await db
    .from('conversations')
    .update({
      last_message_text: rendered.slice(0, 180),
      last_message_at: sentIso,
      updated_at: sentIso,
    })
    .eq('id', conversationId);

  // 9. Audit in `jarvis_actions` so "Recent Jarvis Actions" & todayStats reflect real sends
  await db.from('jarvis_actions').insert({
    account_id: campaign.account_id,
    action_type: 'send_whatsapp_followup',
    status: 'executed',
    priority: 'medium',
    title: `Outreach sent to ${contactName} (${campaign.name})`,
    reasoning: `Personalized campaign message delivered with random ${campaign.min_delay_seconds}–${campaign.max_delay_seconds}s pacing.`,
    target_contact_id: contactId,
    target_conversation_id: conversationId,
    payload: {
      campaignId: campaign.id,
      campaignName: campaign.name,
      contactName,
      phone: recipient.phone,
      messageText: rendered,
    },
    result: {
      whatsappMessageId: waMessageId,
      typingSimulated: campaign.simulate_typing,
      charactersSent: rendered.length,
    },
    executed_at: sentIso,
  });

  return {
    outcome: 'sent',
    contactId,
    conversationId,
    whatsappMessageId: waMessageId,
    renderedMessage: rendered,
  };
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0 || process.env.VITEST) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (typeof t.unref === 'function') t.unref();
  });
}

/**
 * Advances due running campaigns for an account (or across all accounts when
 * `accountId` is omitted, e.g. from `/api/cron/tick`).
 *
 * - When `maxWaitMs > 0` (used by `/api/cron/tick` and the background loop),
 *   it can send multiple paced messages back-to-back within the time budget,
 *   re-checking `status === 'running'` before every recipient so a user
 *   "Pause" stops immediately.
 * - When `maxWaitMs === 0` (used by quick UI poll ticks), it immediately
 *   sends at most 1 recipient if `next_send_at <= now` and returns right away.
 */
export async function processActiveJarvisCampaigns(
  db: SupabaseClient,
  opts: {
    accountId?: string;
    campaignId?: string;
    maxRuntimeMs?: number;
    allowSleepBetweenSends?: boolean;
  } = {}
): Promise<{
  checkedCampaigns: number;
  sent: number;
  failed: number;
  skipped: number;
  completedCampaigns: number;
  pausedCampaigns: number;
}> {
  const stats = {
    checkedCampaigns: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    completedCampaigns: 0,
    pausedCampaigns: 0,
  };

  const startedMs = Date.now();
  const maxRuntimeMs = Math.max(0, opts.maxRuntimeMs ?? 0);
  const allowSleep = Boolean(opts.allowSleepBetweenSends);

  // Query running SQL campaigns
  let query = db
    .from('jarvis_campaigns')
    .select('*')
    .eq('status', 'running')
    .order('next_send_at', { ascending: true, nullsFirst: true })
    .limit(10);
  if (opts.accountId) query = query.eq('account_id', opts.accountId);
  if (opts.campaignId) query = query.eq('id', opts.campaignId);

  const { data: sqlRows, error: sqlErr } = await query;

  if (sqlErr && isMissingTableError(sqlErr)) {
    if (!opts.accountId) return stats;
    return processFallbackCampaigns(db, opts.accountId, {
      campaignId: opts.campaignId,
      maxRuntimeMs,
      allowSleep,
    });
  }

  const running = (sqlRows ?? []) as JarvisCampaignRecord[];
  if (running.length === 0) return stats;

  stats.checkedCampaigns = running.length;

  for (const initialCamp of running) {
    let keepStepping = true;
    while (keepStepping) {
      keepStepping = false;
      const nowMs = Date.now();
      if (maxRuntimeMs > 0 && nowMs - startedMs >= maxRuntimeMs) break;

      // Re-fetch fresh campaign state on every iteration so Pause/Cancel takes effect immediately
      const { data: freshRow } = await db
        .from('jarvis_campaigns')
        .select('*')
        .eq('id', initialCamp.id)
        .maybeSingle();
      if (!freshRow || freshRow.status !== 'running') break;

      const camp = freshRow as JarvisCampaignRecord & { lease_until?: string | null };

      // Quiet hours check if explicitly enabled on this campaign
      if (camp.respect_quiet_hours) {
        const { data: jCfg } = await db
          .from('jarvis_configs')
          .select('quiet_hours_start, quiet_hours_end, timezone')
          .eq('account_id', camp.account_id)
          .maybeSingle();
        if (
          jCfg &&
          isWithinQuietHours(
            new Date(),
            jCfg.quiet_hours_start || '21:00',
            jCfg.quiet_hours_end || '08:00',
            jCfg.timezone || 'UTC'
          )
        ) {
          const nextTime = nextAllowedSendTime(
            new Date(),
            jCfg.quiet_hours_start || '21:00',
            jCfg.quiet_hours_end || '08:00',
            jCfg.timezone || 'UTC'
          );
          await db
            .from('jarvis_campaigns')
            .update({ next_send_at: nextTime.toISOString() })
            .eq('id', camp.id);
          break;
        }
      }

      const nextSendMs = camp.next_send_at ? Date.parse(camp.next_send_at) : 0;
      const waitMs = Math.max(0, nextSendMs - Date.now());
      if (waitMs > 0) {
        const remainingBudget = maxRuntimeMs - (Date.now() - startedMs);
        if (allowSleep && waitMs <= remainingBudget - 3000) {
          await sleep(waitMs);
          // Re-verify still running after sleep
          const { data: postSleep } = await db
            .from('jarvis_campaigns')
            .select('status')
            .eq('id', camp.id)
            .maybeSingle();
          if (!postSleep || postSleep.status !== 'running') break;
        } else {
          break;
        }
      }

      // Check lease
      const leaseMs = camp.lease_until ? Date.parse(camp.lease_until) : 0;
      if (leaseMs > Date.now()) break;

      const nowIso = new Date().toISOString();
      const newLeaseIso = new Date(Date.now() + LEASE_DURATION_MS).toISOString();

      // Atomically acquire lease
      let leaseQuery = db
        .from('jarvis_campaigns')
        .update({ lease_until: newLeaseIso })
        .eq('id', camp.id)
        .eq('status', 'running');
      if (camp.lease_until) {
        leaseQuery = leaseQuery.eq('lease_until', camp.lease_until);
      } else {
        leaseQuery = leaseQuery.is('lease_until', null);
      }
      const { data: leased } = await leaseQuery.select('id').maybeSingle();
      if (!leased) break;

      let unsent: string | null = null;
      try {
        // This worker holds the lease, so a row still marked 'sending' was
        // abandoned by a crash. Whether it went out is unknown: say so
        // rather than risk messaging the person twice.
        await db
          .from('jarvis_campaign_recipients')
          .update({
            status: 'failed',
            error_message: 'Interrupted while sending; it may have been delivered.',
          })
          .eq('campaign_id', camp.id)
          .eq('status', 'sending');

        // Fetch next pending recipient
        const { data: nextRecip, error: nextErr } = await db
          .from('jarvis_campaign_recipients')
          .select('*')
          .eq('campaign_id', camp.id)
          .eq('status', 'pending')
          .order('position', { ascending: true })
          .limit(1)
          .maybeSingle();
        // Not knowing who is next is not the same as having finished.
        if (nextErr) throw new Error(nextErr.message);

        if (!nextRecip) {
          await finalizeCompletedSqlCampaign(db, camp, nowIso);
          stats.completedCampaigns += 1;
          break;
        }

        const recip = nextRecip as JarvisCampaignRecipientRecord;
        const { data: claimedRecip } = await db
          .from('jarvis_campaign_recipients')
          .update({ status: 'sending' })
          .eq('id', recip.id)
          .eq('status', 'pending')
          .select('*')
          .maybeSingle();

        if (!claimedRecip) {
          await db.from('jarvis_campaigns').update({ lease_until: null }).eq('id', camp.id);
          continue;
        }

        const stepStartedAt = Date.now();
        // It only throws before the send, so the recipient can go back.
        unsent = recip.id;
        const delivery = await deliverSingleCampaignRecipient(db, camp, {
          recipient_name: recip.recipient_name,
          phone: recip.phone,
          company: recip.company,
        });
        unsent = null;

        if (delivery.outcome === 'pause_campaign' || delivery.outcome === 'unknown') {
          await Promise.all([
            db
              .from('jarvis_campaign_recipients')
              .update(
                delivery.outcome === 'pause_campaign'
                  ? { status: 'pending' }
                  : {
                      status: 'failed',
                      contact_id: delivery.contactId ?? null,
                      rendered_message: delivery.renderedMessage ?? null,
                      error_message: delivery.errorMessage ?? null,
                    }
              )
              .eq('id', recip.id),
            db
              .from('jarvis_campaigns')
              .update({
                status: 'paused',
                paused_at: new Date().toISOString(),
                lease_until: null,
                next_send_at: null,
                last_error: delivery.errorMessage || 'WhatsApp connection interrupted',
              })
              .eq('id', camp.id),
          ]);
          stats.pausedCampaigns += 1;
          break;
        }

        const finishedIso = new Date().toISOString();
        if (delivery.outcome === 'sent') {
          stats.sent += 1;
          await db
            .from('jarvis_campaign_recipients')
            .update({
              status: 'sent',
              contact_id: delivery.contactId ?? null,
              conversation_id: delivery.conversationId ?? null,
              rendered_message: delivery.renderedMessage ?? null,
              whatsapp_message_id: delivery.whatsappMessageId ?? null,
              sent_at: finishedIso,
              error_message: null,
            })
            .eq('id', recip.id);
        } else if (delivery.outcome === 'skipped') {
          stats.skipped += 1;
          await db
            .from('jarvis_campaign_recipients')
            .update({
              status: 'skipped',
              contact_id: delivery.contactId ?? null,
              error_message: delivery.errorMessage ?? 'Skipped',
            })
            .eq('id', recip.id);
        } else {
          stats.failed += 1;
          await db
            .from('jarvis_campaign_recipients')
            .update({
              status: 'failed',
              contact_id: delivery.contactId ?? null,
              rendered_message: delivery.renderedMessage ?? null,
              error_message: delivery.errorMessage ?? 'Send failed',
            })
            .eq('id', recip.id);
        }

        // Recompute exact counts + check remaining pending recipients
        const [
          { count: sentCount },
          { count: failedCount },
          { count: pendingRemaining, error: remainingErr },
        ] =
          await Promise.all([
            db
              .from('jarvis_campaign_recipients')
              .select('id', { count: 'exact', head: true })
              .eq('campaign_id', camp.id)
              .in('status', ['sent', 'delivered', 'read', 'replied']),
            db
              .from('jarvis_campaign_recipients')
              .select('id', { count: 'exact', head: true })
              .eq('campaign_id', camp.id)
              .eq('status', 'failed'),
            db
              .from('jarvis_campaign_recipients')
              .select('id', { count: 'exact', head: true })
              .eq('campaign_id', camp.id)
              .eq('status', 'pending'),
          ]);

        if (!remainingErr && !pendingRemaining) {
          await finalizeCompletedSqlCampaign(
            db,
            {
              ...camp,
              sent_count: sentCount ?? camp.sent_count,
              failed_count: failedCount ?? camp.failed_count,
            },
            finishedIso
          );
          stats.completedCampaigns += 1;
          break;
        }

        // Subtract typing/send duration so total inter-message gap never exceeds max_delay_seconds
        const elapsedSendMs = Math.max(0, Date.now() - stepStartedAt);
        const targetGapMs = computeRandomDelayMs(camp.min_delay_seconds, camp.max_delay_seconds);
        const nextWaitMs =
          delivery.outcome === 'skipped'
            ? 500
            : Math.max(1000, targetGapMs - Math.min(elapsedSendMs, Math.floor(targetGapMs * 0.5)));
        const nextSendIso = new Date(Date.now() + nextWaitMs).toISOString();

        await db
          .from('jarvis_campaigns')
          .update({
            sent_count: sentCount ?? camp.sent_count,
            failed_count: failedCount ?? camp.failed_count,
            last_sent_at: delivery.outcome === 'sent' ? finishedIso : camp.last_sent_at,
            lease_until: null,
            last_error: delivery.outcome === 'failed' ? delivery.errorMessage ?? null : null,
          })
          .eq('id', camp.id);
        // Paused or cancelled meanwhile: nothing more is due.
        await db
          .from('jarvis_campaigns')
          .update({ next_send_at: nextSendIso })
          .eq('id', camp.id)
          .eq('status', 'running');

        // Continue loop if allowSleep and time budget permits another message
        if (allowSleep && maxRuntimeMs > 0 && Date.now() - startedMs + nextWaitMs + 3500 < maxRuntimeMs) {
          keepStepping = true;
        }
      } catch (err) {
        // One workspace's trouble must not hold up everybody else's campaign.
        const message = err instanceof Error ? err.message : String(err);
        console.error('[jarvis-campaign] step failed:', camp.id, message);
        if (unsent) {
          await db
            .from('jarvis_campaign_recipients')
            .update({ status: 'pending' })
            .eq('id', unsent)
            .eq('status', 'sending');
        }
        await db
          .from('jarvis_campaigns')
          .update({
            lease_until: null,
            last_error: message.slice(0, 400),
            next_send_at: new Date(Date.now() + ERROR_BACKOFF_MS).toISOString(),
          })
          .eq('id', camp.id)
          .eq('status', 'running');
      }
    }
  }

  return stats;
}

async function finalizeCompletedSqlCampaign(
  db: SupabaseClient,
  camp: JarvisCampaignRecord,
  completedIso: string
): Promise<void> {
  await db
    .from('jarvis_campaigns')
    .update({
      status: 'completed',
      sent_count: camp.sent_count,
      failed_count: camp.failed_count,
      completed_at: completedIso,
      next_send_at: null,
      lease_until: null,
    })
    .eq('id', camp.id)
    .neq('status', 'cancelled');

  // Notify account admins/owner upon campaign completion
  try {
    const ownerId = await resolveAccountOwnerUserId(db, camp.account_id, camp.created_by);
    await db.from('notifications').insert({
      account_id: camp.account_id,
      user_id: ownerId,
      type: 'jarvis_briefing',
      title: `Jarvis Campaign Completed: ${camp.name}`,
      body: `Delivered ${camp.sent_count}/${camp.total_recipients} personalized WhatsApp messages${
        camp.failed_count > 0 ? ` (${camp.failed_count} failed)` : ''
      }.`,
    });
  } catch {
    // Non-fatal
  }
}

async function processFallbackCampaigns(
  db: SupabaseClient,
  accountId: string,
  opts: { campaignId?: string; maxRuntimeMs: number; allowSleep: boolean }
): Promise<{
  checkedCampaigns: number;
  sent: number;
  failed: number;
  skipped: number;
  completedCampaigns: number;
  pausedCampaigns: number;
}> {
  const stats = {
    checkedCampaigns: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    completedCampaigns: 0,
    pausedCampaigns: 0,
  };
  const startedMs = Date.now();
  const rows = await loadFallbackActionRows(db, accountId, 15);
  const running = rows.filter(
    (r) =>
      r.data.campaign.status === 'running' &&
      (!opts.campaignId || r.data.campaign.id === opts.campaignId)
  );
  stats.checkedCampaigns = running.length;

  for (const entry of running) {
    let keepStepping = true;
    while (keepStepping) {
      keepStepping = false;
      if (opts.maxRuntimeMs > 0 && Date.now() - startedMs >= opts.maxRuntimeMs) break;

      const freshList = await loadFallbackActionRows(db, accountId, 15);
      const fresh = freshList.find((x) => x.actionId === entry.actionId);
      if (!fresh || fresh.data.campaign.status !== 'running') break;

      const state = fresh.data;
      const camp = state.campaign;

      const nextSendMs = camp.next_send_at ? Date.parse(camp.next_send_at) : 0;
      const waitMs = Math.max(0, nextSendMs - Date.now());
      if (waitMs > 0) {
        const remaining = opts.maxRuntimeMs - (Date.now() - startedMs);
        if (opts.allowSleep && waitMs <= remaining - 3000) {
          await sleep(waitMs);
        } else {
          break;
        }
      }

      if (state.lease_until && Date.parse(state.lease_until) > Date.now()) break;
      state.lease_until = new Date(Date.now() + LEASE_DURATION_MS).toISOString();
      await saveFallbackCampaignState(db, accountId, fresh.actionId, state);

      const recip = state.recipients.find((r) => r.status === 'pending');
      if (!recip) {
        camp.status = 'completed';
        camp.completed_at = new Date().toISOString();
        camp.next_send_at = null;
        state.lease_until = null;
        await saveFallbackCampaignState(db, accountId, fresh.actionId, state);
        stats.completedCampaigns += 1;
        break;
      }

      const stepStartedAt = Date.now();
      const delivery = await deliverSingleCampaignRecipient(db, camp, {
        recipient_name: recip.recipient_name,
        phone: recip.phone,
        company: recip.company,
      });

      const finishedIso = new Date().toISOString();
      state.lease_until = null;

      if (delivery.outcome === 'pause_campaign' || delivery.outcome === 'unknown') {
        if (delivery.outcome === 'unknown') {
          recip.status = 'failed';
          recip.error_message = delivery.errorMessage ?? null;
          camp.failed_count += 1;
        }
        camp.status = 'paused';
        camp.paused_at = finishedIso;
        camp.next_send_at = null;
        camp.last_error = delivery.errorMessage || 'WhatsApp connection interrupted';
        await saveFallbackCampaignState(db, accountId, fresh.actionId, state);
        stats.pausedCampaigns += 1;
        break;
      }

      if (delivery.outcome === 'sent') {
        stats.sent += 1;
        recip.status = 'sent';
        recip.contact_id = delivery.contactId ?? null;
        recip.conversation_id = delivery.conversationId ?? null;
        recip.rendered_message = delivery.renderedMessage ?? null;
        recip.whatsapp_message_id = delivery.whatsappMessageId ?? null;
        recip.sent_at = finishedIso;
        camp.last_sent_at = finishedIso;
      } else if (delivery.outcome === 'skipped') {
        stats.skipped += 1;
        recip.status = 'skipped';
        recip.error_message = delivery.errorMessage ?? 'Skipped';
      } else {
        stats.failed += 1;
        recip.status = 'failed';
        recip.error_message = delivery.errorMessage ?? 'Send failed';
        camp.last_error = recip.error_message;
      }

      camp.sent_count = state.recipients.filter((r) =>
        ['sent', 'delivered', 'read', 'replied'].includes(r.status)
      ).length;
      camp.failed_count = state.recipients.filter((r) => r.status === 'failed').length;

      const hasMorePending = state.recipients.some((r) => r.status === 'pending');
      if (!hasMorePending) {
        camp.status = 'completed';
        camp.completed_at = finishedIso;
        camp.next_send_at = null;
        await saveFallbackCampaignState(db, accountId, fresh.actionId, state);
        stats.completedCampaigns += 1;
        break;
      }

      const elapsedMs = Math.max(0, Date.now() - stepStartedAt);
      const targetGapMs = computeRandomDelayMs(camp.min_delay_seconds, camp.max_delay_seconds);
      const nextWaitMs = Math.max(
        1000,
        targetGapMs - Math.min(elapsedMs, Math.floor(targetGapMs * 0.5))
      );
      camp.next_send_at = new Date(Date.now() + nextWaitMs).toISOString();
      camp.updated_at = finishedIso;
      await saveFallbackCampaignState(db, accountId, fresh.actionId, state);

      if (
        opts.allowSleep &&
        opts.maxRuntimeMs > 0 &&
        Date.now() - startedMs + nextWaitMs + 3500 < opts.maxRuntimeMs
      ) {
        keepStepping = true;
      }
    }
  }

  return stats;
}

/**
 * Attributes an inbound customer WhatsApp reply to any recently sent
 * Jarvis outreach campaign recipient within the last 14 days.
 */
export async function attributeInboundReplyToJarvisCampaign(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<void> {
  try {
    const sinceIso = new Date(Date.now() - 14 * 86_400_000).toISOString();
    const { data: recip, error } = await db
      .from('jarvis_campaign_recipients')
      .select('id, campaign_id')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .in('status', ['sent', 'delivered', 'read'])
      .gte('sent_at', sinceIso)
      .order('sent_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !recip) return;

    const nowIso = new Date().toISOString();
    await db
      .from('jarvis_campaign_recipients')
      .update({ status: 'replied', replied_at: nowIso })
      .eq('id', recip.id);

    const { count } = await db
      .from('jarvis_campaign_recipients')
      .select('id', { count: 'exact', head: true })
      .eq('campaign_id', recip.campaign_id)
      .eq('status', 'replied');

    if (typeof count === 'number') {
      await db
        .from('jarvis_campaigns')
        .update({ replied_count: count })
        .eq('id', recip.campaign_id);
    }
  } catch {
    // Non-fatal
  }
}

// ============================================================
// Lightweight In-Process Background Pacer (for `next start` / `next dev`)
// Supplements `/api/cron/tick` & UI polling while sharing the exact same
// atomic DB lease so zero duplicate messages can ever occur.
// ============================================================

const activeAccountLoops = new Set<string>();

export function kickInProcessCampaignRunner(accountId: string): void {
  if (process.env.VITEST || !hasServiceRoleKey()) return;
  if (activeAccountLoops.has(accountId)) return;
  activeAccountLoops.add(accountId);

  const tick = async () => {
    try {
      const db = supabaseAdmin();
      await processActiveJarvisCampaigns(db, {
        accountId,
        maxRuntimeMs: 38_000,
        allowSleepBetweenSends: true,
      });

      const campaigns = await listJarvisCampaigns(db, accountId, 5);
      const stillRunning = campaigns.find((c) => c.status === 'running');
      if (stillRunning) {
        const nextAt = stillRunning.next_send_at ? Date.parse(stillRunning.next_send_at) : Date.now() + 3000;
        const delay = Math.max(1500, Math.min(20_000, nextAt - Date.now()));
        const t = setTimeout(() => void tick(), delay);
        if (typeof t.unref === 'function') t.unref();
      } else {
        activeAccountLoops.delete(accountId);
      }
    } catch (err) {
      console.warn('[jarvis-campaign] background runner tick error:', err);
      activeAccountLoops.delete(accountId);
    }
  };

  const starter = setTimeout(() => void tick(), 250);
  if (typeof starter.unref === 'function') starter.unref();
}
