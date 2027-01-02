import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { JarvisActionRecord } from '@/types/jarvis';
import { FakeDb } from '@/lib/mbowazap/testing/fake-supabase';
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

describe('executeJarvisAction: send_whatsapp_followup', () => {
  it('writes to nobody who asked us to stop', async () => {
    const db = new FakeDb();
    db.seed('accounts', [{ id: 'a1', owner_user_id: 'u1' }]);
    db.seed('jarvis_actions', [{ id: 'act2', account_id: 'a1' }]);
    db.seed('contact_tags', [{ contact_id: 'c1', tags: { name: 'Opted out' } }]);
    const done = await executeJarvisAction(
      db.client(),
      'a1',
      {
        id: 'act2',
        action_type: 'send_whatsapp_followup',
        target_contact_id: 'c1',
        target_conversation_id: 'v1',
        payload: { messageText: 'Still interested?' },
      } as unknown as JarvisActionRecord,
      'u1'
    );
    expect(done).toMatchObject({ status: 'failed', error_message: 'Skipped: contact has opted out' });
  });
});

describe('executeJarvisAction: create_or_advance_deal', () => {
  it("creates the deal in the account's own currency", async () => {
    const db = new FakeDb();
    db.seed('accounts', [{ id: 'a1', owner_user_id: 'u1', default_currency: 'XAF' }]);
    db.seed('jarvis_actions', [{ id: 'act3', account_id: 'a1' }]);
    db.seed('pipelines', [{ id: 'p1', account_id: 'a1' }]);
    db.seed('pipeline_stages', [{ id: 's1', pipeline_id: 'p1' }]);
    const done = await executeJarvisAction(
      db.client(),
      'a1',
      {
        id: 'act3',
        action_type: 'create_or_advance_deal',
        title: 'New deal',
        target_contact_id: 'c1',
        payload: { pipelineId: 'p1', stageId: 's1', value: 25000 },
      } as unknown as JarvisActionRecord,
      'u1'
    );
    expect(done.status).toBe('executed');
    expect(db.rows('deals')).toMatchObject([{ currency: 'XAF', value: 25000 }]);
  });
});
