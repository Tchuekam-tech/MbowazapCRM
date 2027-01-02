import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { MetaApiError } from '@/lib/whatsapp/meta-api';
import { SendMessageError } from '@/lib/whatsapp/transport/types';

const h = vi.hoisted(() => ({
  ready: true,
  sendText: vi.fn(),
}));

vi.mock('@/lib/whatsapp/inbound/conversations', () => ({
  findOrCreateConversation: async () => ({ conversation: { id: 'own-thread' } }),
}));

vi.mock('@/lib/jarvis/campaign-engine', () => ({
  attributeInboundReplyToJarvisCampaign: vi.fn(),
  checkWhatsAppSendReadiness: async () =>
    h.ready ? { ready: true } : { ready: false, reason: 'phone is offline' },
}));
vi.mock('@/lib/whatsapp/transport', () => ({
  loadTransport: async () => ({
    resolveTarget: () => ({ target: '237600000000' }),
    sendText: h.sendText,
  }),
}));
vi.mock('@/lib/ai/typing-simulator', () => ({
  loadAccountTypingConfig: async () => ({}),
  simulateHumanTyping: async () => {},
}));

import { isRetryableSendFailure, processDueDripEnrollments } from './drip-engine';

const NOW = new Date('2026-05-04T12:00:00.000Z');

type Row = Record<string, unknown>;

/** Just enough of supabase-js: reads answer from `rows`, writes are recorded. */
function fakeDb(rows: Record<string, Row[]>, failingTables: string[] = []) {
  const writes: { table: string; op: string; values: Row }[] = [];
  const from = (table: string) => {
    let op = 'select';
    let values: Row = {};
    let one = false;
    const result = () => {
      if (op !== 'select') {
        writes.push({ table, op, values });
        return { data: one ? { id: 'e1' } : null, error: null };
      }
      if (failingTables.includes(table)) return { data: null, error: { message: 'boom' } };
      const data = rows[table] ?? [];
      return { data: one ? (data[0] ?? null) : data, error: null };
    };
    const query: Record<string, unknown> = {
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      maybeSingle: () => {
        one = true;
        return query;
      },
      update: (v: Row) => {
        op = 'update';
        values = v;
        return query;
      },
      insert: (v: Row) => {
        op = 'insert';
        values = v;
        return query;
      },
    };
    for (const name of ['select', 'eq', 'lte', 'order', 'limit']) query[name] = () => query;
    return query;
  };
  return { db: { from } as unknown as SupabaseClient, writes };
}

function rows(lastError: string | null = null): Record<string, Row[]> {
  return {
    drip_enrollments: [
      {
        id: 'e1',
        sequence_id: 's1',
        account_id: 'a1',
        contact_id: 'c1',
        conversation_id: 'v1',
        current_step_order: 1,
        next_send_at: '2026-05-04T11:00:00.000Z',
        last_error: lastError,
      },
    ],
    drip_sequences: [{ id: 's1', status: 'active', timezone: 'UTC' }],
    drip_sequence_steps: [
      { step_order: 1, delay_minutes: 0, message_type: 'text', content_text: 'Hello' },
    ],
    contacts: [{ id: 'c1', name: 'Ada' }],
    conversations: [{ id: 'v1' }],
  };
}

/** The last write to the enrollment, after the claim. */
const outcome = (writes: { table: string; values: Row }[]) =>
  writes.filter((w) => w.table === 'drip_enrollments').slice(1).at(-1)?.values;

beforeEach(() => {
  h.ready = true;
  h.sendText.mockReset().mockResolvedValue({ messageId: 'wamid.1' });
});

describe('isRetryableSendFailure', () => {
  it('retries what certainly or almost certainly did not go out', () => {
    for (const err of [
      new SendMessageError('mbowazap_session_not_connected', 'offline', 409),
      new SendMessageError('mbowazap_network_error', 'refused', 502),
      new SendMessageError('reply_only_unverified', 'db down', 503),
      new MetaApiError('slow down', { code: 130429, httpStatus: 400 }),
      new MetaApiError('busy', { httpStatus: 429 }),
    ]) {
      expect(isRetryableSendFailure(err)).toBe(true);
    }
  });

  it('does not retry a permanent failure, or one that may have been delivered', () => {
    for (const err of [
      new SendMessageError('mbowazap_timeout', 'no answer', 504),
      new SendMessageError('reply_only', 'never wrote', 409),
      new MetaApiError('window closed', { code: 131047, httpStatus: 400 }),
      new Error('Contact has no valid WhatsApp recipient'),
    ]) {
      expect(isRetryableSendFailure(err)).toBe(false);
    }
  });
});

describe('processDueDripEnrollments', () => {
  it('leases each row from its own turn, not from the start of a slow batch', async () => {
    const batch = rows();
    batch.drip_enrollments.push({ ...batch.drip_enrollments[0], id: 'e2' });
    const { db, writes } = fakeDb(batch);
    vi.useFakeTimers({ now: NOW });
    h.sendText.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 4 * 60_000);
      return { messageId: 'wamid.1' };
    });
    try {
      await processDueDripEnrollments(db, 10, NOW);
    } finally {
      vi.useRealTimers();
    }
    const leases = writes.filter(
      (w) => w.table === 'drip_enrollments' && Object.keys(w.values).join() === 'next_send_at'
    );
    expect(leases.map((w) => w.values.next_send_at)).toEqual([
      '2026-05-04T12:05:00.000Z',
      '2026-05-04T12:09:00.000Z',
    ]);
  });

  it('sends a due step and completes the sequence', async () => {
    const { db, writes } = fakeDb(rows());
    const result = await processDueDripEnrollments(db, 15, NOW);
    expect(result.sent).toBe(1);
    expect(outcome(writes)).toMatchObject({ status: 'completed' });
  });

  it('waits, without failing anyone, while WhatsApp is disconnected', async () => {
    h.ready = false;
    const { db, writes } = fakeDb(rows());
    const result = await processDueDripEnrollments(db, 15, NOW);
    expect(result).toMatchObject({ sent: 0, failed: 0, deferred: 1 });
    expect(h.sendText).not.toHaveBeenCalled();
    expect(outcome(writes)).toEqual({
      next_send_at: '2026-05-04T12:15:00.000Z',
      last_error: 'phone is offline',
    });
  });

  it('keeps the enrollment active after a retryable send failure', async () => {
    h.sendText.mockRejectedValue(
      new SendMessageError('mbowazap_network_error', 'refused', 502)
    );
    const { db, writes } = fakeDb(rows());
    const result = await processDueDripEnrollments(db, 15, NOW);
    expect(result).toMatchObject({ failed: 0, deferred: 1 });
    expect(outcome(writes)).toEqual({
      next_send_at: '2026-05-04T12:15:00.000Z',
      last_error: 'Retrying since 2026-05-04T12:00:00.000Z: refused',
    });
  });

  it('gives up after a day of retries', async () => {
    h.sendText.mockRejectedValue(
      new SendMessageError('mbowazap_network_error', 'refused', 502)
    );
    const { db, writes } = fakeDb(rows('Retrying since 2026-05-03T11:00:00.000Z: refused'));
    const result = await processDueDripEnrollments(db, 15, NOW);
    expect(result.failed).toBe(1);
    expect(outcome(writes)).toMatchObject({ status: 'failed', last_error: 'refused' });
  });

  it('does not write into a conversation that is not this contact\'s', async () => {
    // The scoped lookup finds nothing for a foreign conversation_id.
    const { db, writes } = fakeDb({ ...rows(), conversations: [] });
    await processDueDripEnrollments(db, 15, NOW);
    const message = writes.find((w) => w.table === 'messages');
    expect(message?.values).toMatchObject({ conversation_id: 'own-thread' });
  });

  it.each(['contact_tags', 'drip_sequence_steps', 'contacts', 'conversations'])(
    'neither sends nor closes the enrollment when reading %s fails',
    async (table) => {
      const { db, writes } = fakeDb(rows(), [table]);
      await processDueDripEnrollments(db, 15, NOW);
      expect(h.sendText).not.toHaveBeenCalled();
      expect(outcome(writes)).toBeUndefined();
    }
  );
});
