// Who a broadcast goes to. The wizard's estimate and the send both read
// from here, so the number on the confirm dialog is the number sent.

import type { SupabaseClient } from '@supabase/supabase-js';

import type { Contact } from '@/types';
import { chunk, fetchAllRows } from '@/lib/supabase/fetch-all';
import {
  loadContactIdsWithTags,
  loadOptedOutContactIds,
} from '@/lib/contacts/opt-out';

export type CustomFieldOperator = 'is' | 'is_not' | 'contains';

export interface CustomFieldFilter {
  fieldId: string;
  operator: CustomFieldOperator;
  value: string;
}

export interface AudienceConfig {
  type: 'all' | 'tags' | 'custom_field' | 'csv';
  tagIds?: string[];
  customField?: CustomFieldFilter;
  csvContacts?: { phone: string; name?: string }[];
  /** Contacts carrying any of these tags are subtracted from the result. */
  excludeTagIds?: string[];
}

/** Ids to leave out: the chosen exclude tags, plus anyone opted out. */
export async function loadExcludedContactIds(
  db: SupabaseClient,
  excludeTagIds: readonly string[] = [],
): Promise<Set<string>> {
  const excluded = await loadOptedOutContactIds(db);
  for (const id of await loadContactIdsWithTags(db, excludeTagIds)) {
    excluded.add(id);
  }
  return excluded;
}

export async function loadCustomFieldContactIds(
  db: SupabaseClient,
  { fieldId, operator, value }: CustomFieldFilter,
): Promise<Set<string>> {
  const rows = await fetchAllRows<{ contact_id: string }>((from, to) => {
    let query = db
      .from('contact_custom_values')
      .select('contact_id')
      .eq('custom_field_id', fieldId);
    if (operator === 'is') query = query.eq('value', value);
    else if (operator === 'is_not') query = query.neq('value', value);
    else if (operator === 'contains') query = query.ilike('value', `%${value}%`);
    return query.order('id').range(from, to);
  });
  return new Set(rows.map((r) => r.contact_id));
}

export async function loadAllContacts(db: SupabaseClient): Promise<Contact[]> {
  return fetchAllRows<Contact>((from, to) =>
    db.from('contacts').select('*').order('id').range(from, to),
  );
}

export async function loadContactsByIds(
  db: SupabaseClient,
  ids: readonly string[],
): Promise<Contact[]> {
  const contacts: Contact[] = [];
  for (const part of chunk(ids)) {
    const { data, error } = await db.from('contacts').select('*').in('id', part);
    if (error) throw new Error(`Failed to fetch contacts: ${error.message}`);
    contacts.push(...((data ?? []) as Contact[]));
  }
  return contacts;
}

/**
 * How many people `audience` reaches, or null while it is only partly
 * filled in. A CSV is counted as uploaded; opted-out numbers in it are
 * dropped when the broadcast is created.
 */
export async function countAudience(
  db: SupabaseClient,
  audience: AudienceConfig,
): Promise<number | null> {
  if (audience.type === 'csv') {
    return audience.csvContacts?.length ? audience.csvContacts.length : null;
  }

  let ids: Set<string> | null = null;
  if (audience.type === 'tags') {
    if (!audience.tagIds?.length) return null;
    ids = await loadContactIdsWithTags(db, audience.tagIds);
  } else if (audience.type === 'custom_field') {
    if (!audience.customField?.fieldId || !audience.customField.value) {
      return null;
    }
    ids = await loadCustomFieldContactIds(db, audience.customField);
  }

  const excluded = await loadExcludedContactIds(db, audience.excludeTagIds);
  if (ids) return [...ids].filter((id) => !excluded.has(id)).length;

  // Everyone: count server-side instead of downloading every id. Each
  // excluded id comes from a contact's tag row, so it is in that count.
  const { count, error } = await db
    .from('contacts')
    .select('*', { count: 'exact', head: true });
  if (error) throw new Error(`Failed to count contacts: ${error.message}`);
  return Math.max(0, (count ?? 0) - excluded.size);
}
