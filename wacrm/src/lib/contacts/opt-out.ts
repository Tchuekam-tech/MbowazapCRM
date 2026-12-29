// Who must not receive outbound campaigns. The drip, segment and Jarvis
// engines already apply this rule to tag names; broadcasts use this copy
// of it.

import type { SupabaseClient } from '@supabase/supabase-js';

import { chunk, fetchAllRows } from '@/lib/supabase/fetch-all';

export function isOptOutTagName(name: string | null | undefined): boolean {
  const n = (name ?? '').toLowerCase();
  return n.includes('opt-out') || n.includes('opted out') || n === 'stop';
}

/** Every contact carrying at least one of `tagIds`. */
export async function loadContactIdsWithTags(
  db: SupabaseClient,
  tagIds: readonly string[],
): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const part of chunk(tagIds)) {
    const rows = await fetchAllRows<{ contact_id: string }>((from, to) =>
      db
        .from('contact_tags')
        .select('contact_id')
        .in('tag_id', part)
        .order('id')
        .range(from, to),
    );
    for (const row of rows) ids.add(row.contact_id);
  }
  return ids;
}

/**
 * Contacts tagged as opted out. Pass `accountId` when `db` is a
 * service-role client; a user-scoped one is already limited by RLS.
 */
export async function loadOptedOutContactIds(
  db: SupabaseClient,
  accountId?: string,
): Promise<Set<string>> {
  const tags = await fetchAllRows<{ id: string; name: string | null }>(
    (from, to) => {
      const query = db.from('tags').select('id, name');
      return (accountId ? query.eq('account_id', accountId) : query)
        .order('id')
        .range(from, to);
    },
  );
  const optOutTagIds = tags.filter((t) => isOptOutTagName(t.name)).map((t) => t.id);
  return loadContactIdsWithTags(db, optOutTagIds);
}
