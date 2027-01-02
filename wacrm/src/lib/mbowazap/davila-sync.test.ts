import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const { setBrain } = vi.hoisted(() => ({ setBrain: vi.fn() }));
vi.mock('./client', () => ({ createMbowazapClient: () => ({ setBrain }) }));

import { retireRevokedDavila } from './davila-sync';

const ROWS = [
  { id: '1', account_id: 'owner', mbowazap_session: '237600000001' },
  { id: '2', account_id: 'shop', mbowazap_session: '237600000002' },
];

function fakeDb() {
  const updated: unknown[] = [];
  const db = {
    from: () => ({
      select: () => {
        const chain = { eq: () => chain, not: async () => ({ data: ROWS, error: null }) };
        return chain;
      },
      update: () => ({
        eq: (_: string, id: unknown) => ({
          eq: async () => {
            updated.push(id);
            return { error: null };
          },
        }),
      }),
    }),
  };
  return { db: db as unknown as SupabaseClient, updated };
}

describe('retireRevokedDavila', () => {
  beforeEach(() => {
    setBrain.mockReset().mockResolvedValue({});
    vi.stubEnv('MBOWAZAP_BOT_URL', 'https://bot.example.com');
    vi.stubEnv('MBOWAZAP_SECRET', '0123456789abcdef0123456789abcdef');
    vi.stubEnv('MBOWAZAP_DAVILA_ACCOUNT_IDS', 'owner');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('switches the bot off for unlisted accounts only, then the row', async () => {
    const { db, updated } = fakeDb();
    expect(await retireRevokedDavila(db)).toEqual({ retired: 1, failed: 0 });
    expect(setBrain.mock.calls).toEqual([['237600000002', false]]);
    expect(updated).toEqual(['2']);
  });

  it('leaves the row for the next tick when the bot is unreachable', async () => {
    setBrain.mockRejectedValue(new Error('down'));
    const { db, updated } = fakeDb();
    expect(await retireRevokedDavila(db)).toEqual({ retired: 0, failed: 1 });
    expect(updated).toEqual([]);
  });

  it('touches nobody while no list is set', async () => {
    vi.stubEnv('MBOWAZAP_DAVILA_ACCOUNT_IDS', '');
    await retireRevokedDavila(fakeDb().db);
    expect(setBrain).not.toHaveBeenCalled();
  });
});
