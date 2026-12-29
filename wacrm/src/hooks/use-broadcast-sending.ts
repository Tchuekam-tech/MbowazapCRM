'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import {
  loadAllContacts,
  loadContactsByIds,
  loadCustomFieldContactIds,
  loadExcludedContactIds,
  type AudienceConfig,
} from '@/lib/broadcast-audience';
import {
  holdBroadcastDelivery,
  runBroadcastSendLoop,
  type LoopRecipient,
} from '@/lib/broadcast-send-loop';
import { loadContactIdsWithTags } from '@/lib/contacts/opt-out';
import { normalizeKey } from '@/lib/contacts/dedupe';
import { chunk, fetchAllRows } from '@/lib/supabase/fetch-all';
import { Contact, MessageTemplate } from '@/types';

/**
 * Variable mapping — each template placeholder (by key, usually "1",
 * "2", …) is resolved at send time. `field` maps to a built-in contact
 * field (name/phone/email/company); `custom_field` maps to a
 * contact_custom_values.value row keyed by the custom_fields.id stored
 * in `value`.
 */
export type VariableMapping =
  | { type: 'static'; value: string }
  | { type: 'field'; value: string }
  | { type: 'custom_field'; value: string };

export type {
  AudienceConfig,
  CustomFieldFilter,
  CustomFieldOperator,
} from '@/lib/broadcast-audience';

interface BroadcastPayload {
  name: string;
  template: MessageTemplate;
  audience: AudienceConfig;
  variables: Record<string, VariableMapping>;
  /**
   * Media URL for an IMAGE/VIDEO/DOCUMENT header. Required at send
   * time for media-header templates — Meta rejects the send without
   * it. Passed through as `messageParams.headerMediaUrl`; the builder
   * falls back to the template's stored URL only when this is empty.
   */
  headerMediaUrl?: string;
}

interface UseBroadcastSendingReturn {
  createAndSendBroadcast: (payload: BroadcastPayload) => Promise<string>;
  scheduleBroadcast: (
    payload: BroadcastPayload,
    scheduledAtIso: string,
  ) => Promise<string>;
  isProcessing: boolean;
  progress: number;
}

/** `broadcast_recipients` inserts are independent of the send rate. */
const INSERT_BATCH_SIZE = 200;

/** contactId → (customFieldId → value). */
type CustomValueIndex = Map<string, Map<string, string>>;

/**
 * Per-contact resolution of custom-field placeholders. Static and
 * built-in-field mappings resolve synchronously; custom fields read
 * from a pre-built index to avoid N+1 queries during the send loop.
 */
export function resolveVariables(
  variables: Record<string, VariableMapping>,
  contact: Contact,
  customValues?: Map<string, string>,
): string[] {
  // Keys are typically "1","2",... — numeric-aware sort keeps
  // {{1}} before {{10}}.
  const keys = Object.keys(variables).sort((a, b) => {
    const an = Number(a);
    const bn = Number(b);
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    return a.localeCompare(b);
  });

  return keys.map((key) => {
    const v = variables[key];
    if (v.type === 'static') return v.value;

    if (v.type === 'field') {
      const fieldMap: Record<string, string | undefined> = {
        name: contact.name,
        phone: contact.phone,
        email: contact.email,
        company: contact.company,
      };
      return fieldMap[v.value] ?? '';
    }

    // custom_field
    return customValues?.get(v.value) ?? '';
  });
}

/**
 * Bulk-fetch contact_custom_values for a set of contacts. Returns an
 * index keyed by contact_id → field_id → value.
 */
async function fetchCustomValueIndex(
  supabase: ReturnType<typeof createClient>,
  contactIds: string[],
): Promise<CustomValueIndex> {
  const index: CustomValueIndex = new Map();

  for (const slice of chunk(contactIds)) {
    const rows = await fetchAllRows<{
      contact_id: string;
      custom_field_id: string;
      value: string | null;
    }>((from, to) =>
      supabase
        .from('contact_custom_values')
        .select('contact_id, custom_field_id, value')
        .in('contact_id', slice)
        .order('id')
        .range(from, to),
    );

    for (const row of rows) {
      const bucket = index.get(row.contact_id) ?? new Map<string, string>();
      bucket.set(row.custom_field_id, row.value ?? '');
      index.set(row.contact_id, bucket);
    }
  }
  return index;
}

export function useBroadcastSending(): UseBroadcastSendingReturn {
  const { accountId } = useAuth();
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);

  async function resolveAudience(audience: AudienceConfig): Promise<Contact[]> {
    const supabase = createClient();

    let contacts: Contact[] = [];

    if (audience.type === 'all') {
      contacts = await loadAllContacts(supabase);
    } else if (audience.type === 'tags' && audience.tagIds?.length) {
      contacts = await loadContactsByIds(supabase, [
        ...(await loadContactIdsWithTags(supabase, audience.tagIds)),
      ]);
    } else if (audience.type === 'custom_field' && audience.customField) {
      contacts = await loadContactsByIds(supabase, [
        ...(await loadCustomFieldContactIds(supabase, audience.customField)),
      ]);
    } else if (audience.type === 'csv' && audience.csvContacts) {
      contacts = await upsertCsvContacts(supabase, audience.csvContacts);
    }

    // Exclude tags and opt-outs apply to every audience, CSV included:
    // uploading a number again does not undo its opt-out.
    const excluded = await loadExcludedContactIds(
      supabase,
      audience.excludeTagIds,
    );
    return contacts.filter((c) => !excluded.has(c.id));
  }

  /**
   * CSV uploads arrive as raw phone/name pairs, not DB rows. Before we
   * can insert broadcast_recipients (whose contact_id FKs contacts.id),
   * we need real contacts.id UUIDs. So: look up each CSV phone in the
   * caller's contacts table; insert any that don't exist; return the
   * resolved set.
   *
   * Pre-existing implementation synthesized `csv-N` strings as
   * contact_id, which failed the UUID cast on insert — every CSV
   * broadcast silently created zero recipients.
   *
   * Matching is on the normalized number throughout, so it agrees with
   * the account-wide unique index rather than colliding with it.
   */
  async function upsertCsvContacts(
    supabase: ReturnType<typeof createClient>,
    csvRows: { phone: string; name?: string }[],
  ): Promise<Contact[]> {
    if (csvRows.length === 0) return [];

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      throw new Error('You are not signed in.');
    }
    if (!accountId) {
      throw new Error('Your profile is not linked to an account.');
    }

    // De-duplicate within the CSV on the NORMALIZED number — the same
    // key the DB's UNIQUE (account_id, phone_normalized) index uses
    // (migration 022). Keyed on the raw string instead, "+1 555-0100"
    // and "15550100" survived as two rows and the insert below died on
    // a 23505, failing the whole broadcast.
    const uniqueByKey = new Map<string, { phone: string; name?: string }>();
    for (const row of csvRows) {
      const key = normalizeKey(row.phone);
      if (key && !uniqueByKey.has(key)) uniqueByKey.set(key, row);
    }
    const keys = [...uniqueByKey.keys()];

    // Look up the contacts already in this ACCOUNT. Scoping to `user_id`
    // missed rows a teammate created on a shared account, so those
    // numbers looked new and their inserts collided with the
    // account-wide unique index.
    const byKey = new Map<string, Contact>();
    for (const part of chunk(keys)) {
      const { data: existing, error: lookupErr } = await supabase
        .from('contacts')
        .select('*')
        .eq('account_id', accountId)
        .in('phone_normalized', part);
      if (lookupErr) {
        throw new Error(`Failed to look up CSV contacts: ${lookupErr.message}`);
      }
      for (const c of (existing ?? []) as Contact[]) {
        const key = normalizeKey(c.phone ?? '');
        if (key) byKey.set(key, c);
      }
    }

    // Insert only missing contacts, in one batch per 200 rows (PostgREST
    // has a default payload cap — 200 keeps individual requests small).
    const missing = keys
      .filter((k) => !byKey.has(k))
      .map((k) => uniqueByKey.get(k)!)
      .map((row) => ({
        user_id: user.id,
        account_id: accountId,
        phone: row.phone,
        name: row.name ?? null,
      }));

    const INSERT_CHUNK = 200;
    for (let i = 0; i < missing.length; i += INSERT_CHUNK) {
      const chunk = missing.slice(i, i + INSERT_CHUNK);
      const { data: inserted, error: insertErr } = await supabase
        .from('contacts')
        .insert(chunk)
        .select();
      if (insertErr) {
        throw new Error(`Failed to create CSV contacts: ${insertErr.message}`);
      }
      for (const c of (inserted ?? []) as Contact[]) {
        const key = normalizeKey(c.phone ?? '');
        if (key) byKey.set(key, c);
      }
    }

    // Preserve input order so analytics roughly matches the CSV order.
    return keys
      .map((k) => byKey.get(k))
      .filter((c): c is Contact => Boolean(c));
  }

  async function createAndSendBroadcast(payload: BroadcastPayload): Promise<string> {
    setIsProcessing(true);
    setProgress(0);

    const supabase = createClient();

    try {
      // ── Step 0: Resolve current user ──────────────────────────────
      // broadcasts.user_id is NOT NULL + guarded by RLS
      // (auth.uid() = user_id). Without this, the INSERT below was
      // silently failing with 23502 / 42501 — the wizard would
      // no-op with no feedback.
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) {
        throw new Error('You are not signed in.');
      }
      if (!accountId) {
        throw new Error('Your profile is not linked to an account.');
      }

      // ── Step 1: Resolve audience contacts ─────────────────────────
      setProgress(5);
      const contacts = await resolveAudience(payload.audience);

      if (contacts.length === 0) {
        throw new Error('No contacts found for this audience.');
      }

      // ── Step 2: Resolve template params ───────────────────────────
      // Before anything is written, so a failed lookup leaves no
      // half-made broadcast behind. Each recipient row carries its
      // params: they are what makes the campaign resumable server-side
      // (issue #472) if this tab goes away.
      setProgress(10);
      const customValueIndex = await fetchCustomValueIndex(
        supabase,
        contacts.map((c) => c.id),
      );

      // ── Step 3: Create broadcast row ──────────────────────────────
      setProgress(20);
      const { data: broadcast, error: broadcastError } = await supabase
        .from('broadcasts')
        .insert({
          user_id: user.id,
          account_id: accountId,
          name: payload.name,
          template_name: payload.template.name,
          template_language: payload.template.language ?? 'en_US',
          template_variables: payload.variables,
          audience_filter: {
            type: payload.audience.type,
            tagIds: payload.audience.tagIds,
            customField: payload.audience.customField,
            excludeTagIds: payload.audience.excludeTagIds,
            ...(payload.headerMediaUrl?.trim()
              ? { headerMediaUrl: payload.headerMediaUrl.trim() }
              : {}),
          },
          status: 'sending',
          total_recipients: contacts.length,
          sent_count: 0,
          delivered_count: 0,
          read_count: 0,
          replied_count: 0,
          failed_count: 0,
        })
        .select()
        .single();

      if (broadcastError || !broadcast) {
        throw new Error(
          `Failed to create broadcast: ${broadcastError?.message ?? 'unknown error'}`,
        );
      }

      // Claimed before the recipient rows exist, so no Resume can start
      // on them while this tab is working.
      await holdBroadcastDelivery(supabase, broadcast.id);

      // ── Step 4: Insert recipient rows, then read them back ────────
      let recipients: LoopRecipient[];
      try {
        await insertRecipients(supabase, broadcast.id, contacts, (contact) =>
          resolveVariables(
            payload.variables,
            contact,
            customValueIndex.get(contact.id),
          ),
        );

        setProgress(30);
        recipients = await fetchAllRows<LoopRecipient>((from, to) =>
          supabase
            .from('broadcast_recipients')
            .select('*, contact:contacts(*)')
            .eq('broadcast_id', broadcast.id)
            .order('id')
            .range(from, to),
        );
      } catch (err) {
        await holdBroadcastDelivery(supabase, broadcast.id, 0);
        throw err;
      }

      // Media-header templates (image/video/document) require a media
      // URL on every send. Collected in the personalize step and applied
      // to all recipients; falls back to the template's stored URL on the
      // server when omitted.
      const headerType = payload.template.header_type;
      const isMediaHeader =
        headerType === 'image' ||
        headerType === 'video' ||
        headerType === 'document';
      const headerMediaUrl = payload.headerMediaUrl?.trim();

      // ── Step 5: Send ──────────────────────────────────────────────
      await runBroadcastSendLoop({
        db: supabase,
        broadcastId: broadcast.id,
        recipients,
        templateName: payload.template.name,
        templateLanguage: payload.template.language ?? 'en_US',
        messageParams:
          isMediaHeader && headerMediaUrl ? { headerMediaUrl } : undefined,
        onProgress: (fraction) => setProgress(30 + Math.round(fraction * 65)),
      });

      setProgress(100);
      return broadcast.id;
    } finally {
      setIsProcessing(false);
    }
  }

  /** Insert the frozen recipient rows, marking the broadcast failed if it can't. */
  async function insertRecipients(
    supabase: ReturnType<typeof createClient>,
    broadcastId: string,
    contacts: Contact[],
    paramsFor: (contact: Contact) => string[],
  ): Promise<void> {
    const rows = contacts.map((contact) => ({
      broadcast_id: broadcastId,
      contact_id: contact.id,
      status: 'pending' as const,
      template_params: paramsFor(contact),
    }));

    for (let i = 0; i < rows.length; i += INSERT_BATCH_SIZE) {
      const { error } = await supabase
        .from('broadcast_recipients')
        .insert(rows.slice(i, i + INSERT_BATCH_SIZE));
      if (error) {
        // An incomplete recipient set must not run: webhook status
        // updates would miss rows and the counts would drift.
        await supabase
          .from('broadcasts')
          .update({ status: 'failed', failed_count: contacts.length })
          .eq('id', broadcastId);
        throw new Error(
          `Failed to insert recipient batch ${i / INSERT_BATCH_SIZE + 1}: ${error.message}`,
        );
      }
    }
  }

  /**
   * Persist a scheduled broadcast and all frozen recipient rows (`status: 'pending'`)
   * so `/api/cron/tick` delivers the campaign automatically once `scheduled_at` arrives.
   */
  async function scheduleBroadcast(
    payload: BroadcastPayload,
    scheduledAtIso: string,
  ): Promise<string> {
    setIsProcessing(true);
    setProgress(0);

    const supabase = createClient();

    try {
      const scheduledDate = new Date(scheduledAtIso);
      if (Number.isNaN(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now()) {
        throw new Error('Scheduled time must be in the future.');
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) {
        throw new Error('You are not signed in.');
      }
      if (!accountId) {
        throw new Error('Your profile is not linked to an account.');
      }

      setProgress(15);
      const contacts = await resolveAudience(payload.audience);
      if (contacts.length === 0) {
        throw new Error('No contacts found for this audience.');
      }

      setProgress(35);
      const customValueIndex = await fetchCustomValueIndex(
        supabase,
        contacts.map((c) => c.id),
      );

      // Written as a draft and only then scheduled: the cron sweep picks
      // up any 'scheduled' row, recipients or not.
      const { data: broadcast, error: broadcastError } = await supabase
        .from('broadcasts')
        .insert({
          user_id: user.id,
          account_id: accountId,
          name: payload.name.trim(),
          template_name: payload.template.name,
          template_language: payload.template.language ?? 'en_US',
          template_variables: payload.variables,
          audience_filter: {
            type: payload.audience.type,
            tagIds: payload.audience.tagIds,
            customField: payload.audience.customField,
            excludeTagIds: payload.audience.excludeTagIds,
            ...(payload.headerMediaUrl?.trim()
              ? { headerMediaUrl: payload.headerMediaUrl.trim() }
              : {}),
          },
          status: 'draft',
          scheduled_at: scheduledDate.toISOString(),
          total_recipients: contacts.length,
          sent_count: 0,
          delivered_count: 0,
          read_count: 0,
          replied_count: 0,
          failed_count: 0,
        })
        .select()
        .single();

      if (broadcastError || !broadcast) {
        throw new Error(
          `Failed to schedule broadcast: ${broadcastError?.message ?? 'unknown error'}`,
        );
      }

      setProgress(60);
      await insertRecipients(supabase, broadcast.id, contacts, (contact) =>
        resolveVariables(
          payload.variables,
          contact,
          customValueIndex.get(contact.id),
        ),
      );

      const { error: scheduleError } = await supabase
        .from('broadcasts')
        .update({ status: 'scheduled' })
        .eq('id', broadcast.id);
      if (scheduleError) {
        throw new Error(
          `Failed to schedule broadcast: ${scheduleError.message}`,
        );
      }

      setProgress(100);
      return broadcast.id;
    } finally {
      setIsProcessing(false);
    }
  }

  return { createAndSendBroadcast, scheduleBroadcast, isProcessing, progress };
}
