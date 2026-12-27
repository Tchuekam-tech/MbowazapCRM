import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const mockClaim = vi.fn();
const mockRelease = vi.fn();
const mockPlan = vi.fn();
const mockMarkSending = vi.fn();
const mockDeliver = vi.fn();

vi.mock('@/lib/whatsapp/broadcast-resume', () => ({
  claimBroadcastDelivery: (...args: unknown[]) => mockClaim(...args),
  releaseBroadcastDelivery: (...args: unknown[]) => mockRelease(...args),
  planBroadcastResume: (...args: unknown[]) => mockPlan(...args),
  markBroadcastSending: (...args: unknown[]) => mockMarkSending(...args),
}));

vi.mock('@/lib/whatsapp/broadcast-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/whatsapp/broadcast-core')>();
  return {
    ...actual,
    deliverBroadcast: (...args: unknown[]) => mockDeliver(...args),
  };
});

const { BroadcastError } = await import('@/lib/whatsapp/broadcast-core');
const { processDueScheduledBroadcasts } = await import('./broadcast-scheduler');

function makeDb(dueRows: Array<{ id: string; account_id: string; scheduled_at: string }>) {
  const updates: Array<{ id: string; payload: Record<string, unknown> }> = [];
  const db = {
    from: () => ({
      select: () => ({
        eq: () => ({
          not: () => ({
            lte: () => ({
              order: () => ({
                limit: async () => ({ data: dueRows, error: null }),
              }),
            }),
          }),
        }),
      }),
      update: (payload: Record<string, unknown>) => ({
        eq: async (_col: string, id: string) => {
          updates.push({ id, payload });
          return { error: null };
        },
      }),
    }),
  } as unknown as SupabaseClient;
  return { db, updates };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('processDueScheduledBroadcasts', () => {
  it('claims, delivers, and releases due scheduled broadcasts', async () => {
    const { db } = makeDb([
      { id: 'bc-1', account_id: 'acc-1', scheduled_at: '2026-12-27T10:00:00Z' },
      { id: 'bc-2', account_id: 'acc-2', scheduled_at: '2026-12-27T10:05:00Z' },
    ]);

    mockClaim.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    mockPlan.mockResolvedValueOnce({ plan: { broadcastId: 'bc-1', planned: [] }, remaining: 0, unsendable: 0 });
    mockMarkSending.mockResolvedValueOnce(undefined);
    mockDeliver.mockResolvedValueOnce(undefined);
    mockRelease.mockResolvedValue(undefined);

    const res = await processDueScheduledBroadcasts(db, 3);
    expect(res).toEqual({ checked: 2, processed: 1, failed: 0, skippedLocked: 1 });
    expect(mockMarkSending).toHaveBeenCalledWith(db, 'bc-1');
    expect(mockDeliver).toHaveBeenCalledTimes(1);
    expect(mockRelease).toHaveBeenCalledWith(db, 'bc-1');
  });

  it('marks terminal planning failures as failed and still releases lock', async () => {
    const { db, updates } = makeDb([
      { id: 'bc-bad', account_id: 'acc-1', scheduled_at: '2026-12-27T10:00:00Z' },
    ]);

    mockClaim.mockResolvedValueOnce(true);
    mockPlan.mockRejectedValueOnce(new BroadcastError('meta_only', 'Meta only', 409));
    mockRelease.mockResolvedValue(undefined);

    const res = await processDueScheduledBroadcasts(db, 3);
    expect(res).toEqual({ checked: 1, processed: 0, failed: 1, skippedLocked: 0 });
    expect(updates).toHaveLength(1);
    expect(updates[0].id).toBe('bc-bad');
    expect(updates[0].payload.status).toBe('failed');
    expect(mockRelease).toHaveBeenCalledWith(db, 'bc-bad');
  });
});
