import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { JarvisActionRecord } from '@/types/jarvis';
import { executeJarvisAction } from './autonomous-engine';

/** `contactInAccount` decides what the account-scoped contact lookup finds. */
function fakeDb(contactInAccount: boolean) {
  const upserts: string[] = [];
  const from = (table: string) => {
    let patch: Record<string, unknown> | null = null;
    const answer = () => {
      if (patch) return { data: { id: 'act1', ...patch }, error: null };
      if (table === 'contacts') {
        return { data: contactInAccount ? { id: 'c1' } : null, error: null };
      }
      if (table === 'tags') return { data: { id: 't1' }, error: null };
      return { data: null, error: null };
    };
    const query: Record<string, unknown> = {
      maybeSingle: async () => answer(),
      single: async () => answer(),
      update: (values: Record<string, unknown>) => {
        patch = values;
        return query;
      },
      upsert: async () => {
        upserts.push(table);
        return { error: null };
      },
    };
    for (const name of ['select', 'eq', 'ilike']) query[name] = () => query;
    return query;
  };
  return { db: { from } as unknown as SupabaseClient, upserts };
}

const action = {
  id: 'act1',
  action_type: 'tag_contact',
  target_contact_id: 'c1',
  payload: { tagName: 'VIP' },
} as unknown as JarvisActionRecord;

describe('executeJarvisAction: tag_contact', () => {
  it('tags a contact of this account', async () => {
    const { db, upserts } = fakeDb(true);
    const done = await executeJarvisAction(db, 'a1', action, 'u1');
    expect(done.status).toBe('executed');
    expect(upserts).toEqual(['contact_tags']);
  });

  it("refuses another account's contact", async () => {
    const { db, upserts } = fakeDb(false);
    const done = await executeJarvisAction(db, 'a1', action, 'u1');
    expect(done.status).toBe('failed');
    expect(upserts).toEqual([]);
  });
});
