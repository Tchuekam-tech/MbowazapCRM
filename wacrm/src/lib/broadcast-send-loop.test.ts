import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  runBroadcastSendLoop,
  SEND_BATCH_SIZE,
  type LoopRecipient,
} from './broadcast-send-loop';

/** An in-memory stand-in for the two tables and the lease RPC. */
function fakeDb(ids: string[]) {
  const rows = new Map<string, Record<string, unknown>>(
    ids.map((id) => [id, { id, status: 'pending' }]),
  );
  const state = {
    rows,
    broadcastStatus: undefined as unknown,
    leaseCalls: [] as number[],
    leaseGranted: true,
    statusReadFails: false,
  };
  const db = {
    rpc: async (_name: string, args: { p_seconds: number }) => {
      state.leaseCalls.push(args.p_seconds);
      return { data: state.leaseGranted, error: null };
    },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let patch: Record<string, unknown> | null = null;
      let counting = false;
      let wanted: string[] | null = null;
      const b: Record<string, unknown> = {
        select: (_cols: string, opts?: { head?: boolean }) => {
          counting = !!opts?.head;
          return b;
        },
        update: (row: Record<string, unknown>) => {
          patch = row;
          return b;
        },
        eq: (col: string, val: unknown) => {
          filters[col] = val;
          return b;
        },
        in: (_col: string, vals: string[]) => {
          wanted = vals;
          return b;
        },
        then: (resolve: (r: unknown) => unknown) => {
          if (patch) {
            if (table === 'broadcasts') state.broadcastStatus = patch.status;
            else Object.assign(rows.get(filters.id as string)!, patch);
            return resolve({ error: null });
          }
          const matching = [...rows.values()].filter(
            (r) =>
              (!wanted || wanted.includes(r.id as string)) &&
              (!filters.status || r.status === filters.status),
          );
          if (counting) return resolve({ count: matching.length, error: null });
          return resolve(
            state.statusReadFails
              ? { data: null, error: { message: 'offline' } }
              : { data: matching, error: null },
          );
        },
      };
      return b;
    },
  } as unknown as SupabaseClient;
  return { db, state };
}

function recipients(n: number): LoopRecipient[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `r${i}`,
    template_params: [],
    contact: { phone: `+1555000${String(i).padStart(4, '0')}` },
  }));
}

/** An API that accepts every number it is given. */
function okApi() {
  const sentTo: string[] = [];
  const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {
      recipients: { phone: string }[];
    };
    sentTo.push(...body.recipients.map((r) => r.phone));
    return Response.json({
      results: body.recipients.map((r) => ({
        phone: r.phone,
        status: 'sent',
        whatsapp_message_id: `wamid.${r.phone}`,
      })),
    });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, sentTo };
}

const base = {
  broadcastId: 'b-1',
  templateName: 'promo',
  templateLanguage: 'en_US',
  sleep: async () => {},
};

const ids = (list: LoopRecipient[]) => list.map((r) => r.id);

describe('runBroadcastSendLoop', () => {
  it('sends every batch, records each outcome and releases the lease', async () => {
    const list = recipients(SEND_BATCH_SIZE + 2);
    const { db, state } = fakeDb(ids(list));
    const { fetchImpl, sentTo } = okApi();

    await runBroadcastSendLoop({ ...base, db, recipients: list, fetchImpl });

    expect(sentTo).toHaveLength(12);
    expect(state.rows.get('r11')).toMatchObject({
      status: 'sent',
      whatsapp_message_id: 'wamid.+15550000011',
    });
    expect(state.broadcastStatus).toBe('sent');
    // Renewed before each batch, released at the end.
    expect(state.leaseCalls).toEqual([300, 300, 0]);
  });

  it('does not re-send to people a resume has already handled', async () => {
    const list = recipients(3);
    const { db, state } = fakeDb(ids(list));
    state.rows.get('r1')!.status = 'sent';
    const { fetchImpl, sentTo } = okApi();

    await runBroadcastSendLoop({ ...base, db, recipients: list, fetchImpl });

    expect(sentTo).toEqual(['+15550000000', '+15550000002']);
  });

  it('stops when a server pass has taken the campaign over', async () => {
    const list = recipients(3);
    const { db, state } = fakeDb(ids(list));
    state.leaseGranted = false;
    const { fetchImpl, sentTo } = okApi();

    await runBroadcastSendLoop({ ...base, db, recipients: list, fetchImpl });

    expect(sentTo).toEqual([]);
    expect(state.broadcastStatus).toBeUndefined();
  });

  it('leaves a batch pending when it cannot tell what was already sent', async () => {
    const list = recipients(3);
    const { db, state } = fakeDb(ids(list));
    state.statusReadFails = true;
    const { fetchImpl, sentTo } = okApi();

    await runBroadcastSendLoop({ ...base, db, recipients: list, fetchImpl });

    expect(sentTo).toEqual([]);
    expect(state.rows.get('r0')!.status).toBe('pending');
    // Still 'sending': Resume can pick them up.
    expect(state.broadcastStatus).toBeUndefined();
  });

  it('waits out a 429, renewing the lease before trying again', async () => {
    const list = recipients(1);
    const { db, state } = fakeDb(ids(list));
    const { fetchImpl, sentTo } = okApi();
    vi.mocked(fetchImpl).mockResolvedValueOnce(
      new Response('{}', { status: 429, headers: { 'Retry-After': '2' } }),
    );

    await runBroadcastSendLoop({ ...base, db, recipients: list, fetchImpl });

    expect(sentTo).toHaveLength(1);
    expect(state.rows.get('r0')!.status).toBe('sent');
    expect(state.leaseCalls).toEqual([300, 300, 0]);
  });

  it('fails a recipient with no phone instead of leaving it pending', async () => {
    const list = recipients(2);
    list[1]!.contact = null;
    const { db, state } = fakeDb(ids(list));
    const { fetchImpl } = okApi();

    await runBroadcastSendLoop({ ...base, db, recipients: list, fetchImpl });

    expect(state.rows.get('r1')).toMatchObject({
      status: 'failed',
      error_message: 'No phone number on contact',
    });
    expect(state.broadcastStatus).toBe('sent');
  });
});
