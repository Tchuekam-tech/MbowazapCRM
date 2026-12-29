import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  conversations: [] as Record<string, string>[],
  send: vi.fn(async () => ({ messageId: 'm1' })),
}));

vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      const filters: [string, unknown][] = [];
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (col: string, v: unknown) => (filters.push([col, v]), b),
        insert: async () => ({ error: null }),
        update: () => b,
        maybeSingle: async () => {
          if (table === 'contacts') return { data: { id: 'c1' }, error: null };
          const row = h.conversations.find((c) =>
            filters.every(([col, v]) => c[col] === v),
          );
          return { data: row ?? null, error: null };
        },
        then: (ok: (v: unknown) => unknown) => ok({ error: null }),
      };
      return b;
    },
  }),
}));

vi.mock('@/lib/ai/reply-control', () => ({
  assertAutomationAllowed: async () => {},
}));

vi.mock('@/lib/whatsapp/transport', () => ({
  loadTransport: async () => ({
    provider: 'mbowazap',
    resolveTarget: () => ({ target: '15551234567', isPhone: true }),
    sendText: h.send,
  }),
}));

import { engineSendText } from './meta-send';

const args = {
  accountId: 'acc',
  userId: 'u1',
  contactId: 'c1',
  text: 'hello',
};

beforeEach(() => {
  h.send.mockClear();
  h.conversations = [
    { id: 'mine', account_id: 'acc', contact_id: 'c1' },
    { id: 'other-contact', account_id: 'acc', contact_id: 'c2' },
    { id: 'other-account', account_id: 'acc-2', contact_id: 'c9' },
  ];
});

describe('engineSendText', () => {
  it("sends into the contact's own conversation", async () => {
    await engineSendText({ ...args, conversationId: 'mine' });
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it.each(['other-account', 'other-contact', 'missing'])(
    'sends nothing for the %s conversation',
    async (conversationId) => {
      await expect(
        engineSendText({ ...args, conversationId }),
      ).rejects.toThrow('conversation not found for this contact');
      expect(h.send).not.toHaveBeenCalled();
    },
  );
});
