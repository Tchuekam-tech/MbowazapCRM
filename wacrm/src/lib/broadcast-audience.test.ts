import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { countAudience } from './broadcast-audience';

type Row = Record<string, unknown>;

/** Filters rows in memory and, like PostgREST, caps each response. */
function fakeDb(tables: Record<string, Row[]>, maxRows = 1000) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      let counting = false;
      let range: [number, number] = [0, Number.MAX_SAFE_INTEGER];
      const b: Record<string, unknown> = {
        select: (_cols: string, opts?: { head?: boolean }) => {
          counting = !!opts?.head;
          return b;
        },
        eq: (col: string, val: unknown) => {
          rows = rows.filter((r) => r[col] === val);
          return b;
        },
        in: (col: string, vals: unknown[]) => {
          rows = rows.filter((r) => vals.includes(r[col]));
          return b;
        },
        order: () => b,
        range: (from: number, to: number) => {
          range = [from, to];
          return b;
        },
        then: (resolve: (r: unknown) => unknown) => {
          if (counting) return resolve({ count: rows.length, error: null });
          const page = rows.slice(range[0], range[1] + 1).slice(0, maxRows);
          return resolve({ data: page, error: null });
        },
      };
      return b;
    },
  } as unknown as SupabaseClient;
}

const contacts = Array.from({ length: 2500 }, (_, i) => ({ id: `c${i}` }));
const tagRows = [
  { id: 't-vip', name: 'VIP' },
  { id: 't-old', name: 'Churned' },
  { id: 't-out', name: 'Opted out' },
];
const contactTags = [
  // 1 500 VIPs: more than one response can carry.
  ...Array.from({ length: 1500 }, (_, i) => ({
    contact_id: `c${i}`,
    tag_id: 't-vip',
  })),
  { contact_id: 'c1', tag_id: 't-old' },
  { contact_id: 'c2', tag_id: 't-out' },
  { contact_id: 'c2000', tag_id: 't-out' },
];
const db = fakeDb({ contacts, tags: tagRows, contact_tags: contactTags });

describe('countAudience', () => {
  it('counts past the 1 000-row response cap, minus opt-outs', async () => {
    expect(await countAudience(db, { type: 'tags', tagIds: ['t-vip'] })).toBe(
      1499,
    );
  });

  it('applies exclude tags on top of opt-outs', async () => {
    expect(
      await countAudience(db, {
        type: 'tags',
        tagIds: ['t-vip'],
        excludeTagIds: ['t-old'],
      }),
    ).toBe(1498);
  });

  it('subtracts them from "everyone" too', async () => {
    expect(await countAudience(db, { type: 'all' })).toBe(2498);
  });

  it('is complete on a project that caps responses below a page', async () => {
    const small = fakeDb(
      { contacts, tags: tagRows, contact_tags: contactTags },
      100,
    );
    expect(
      await countAudience(small, { type: 'tags', tagIds: ['t-vip'] }),
    ).toBe(1499);
  });

  it('reads custom field values by custom_field_id', async () => {
    const withValues = fakeDb({
      contact_custom_values: [
        { contact_id: 'c1', custom_field_id: 'f1', value: 'gold' },
        { contact_id: 'c3', custom_field_id: 'f1', value: 'silver' },
      ],
    });
    expect(
      await countAudience(withValues, {
        type: 'custom_field',
        customField: { fieldId: 'f1', operator: 'is', value: 'gold' },
      }),
    ).toBe(1);
  });

  it('has no number for a half-configured audience', async () => {
    expect(await countAudience(db, { type: 'tags', tagIds: [] })).toBeNull();
    expect(await countAudience(db, { type: 'csv' })).toBeNull();
  });
});
