import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDb } from '@/lib/mbowazap/testing/fake-supabase';

const h = vi.hoisted(() => ({ db: null as unknown as FakeDb, sendText: vi.fn() }));
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ supabase: h.db.client(), accountId: 'a1', userId: 'u1' }),
  getCurrentAccount: vi.fn(),
  toErrorResponse: (err: Error) => Response.json({ error: err.message }, { status: 500 }),
}));
vi.mock('@/lib/whatsapp/transport', () => ({
  loadTransport: async () => ({
    provider: 'mbowazap',
    resolveTarget: ({ phone }: { phone: string }) => ({ target: phone }),
    sendText: h.sendText,
  }),
}));
vi.mock('@/lib/whatsapp/inbound/conversations', () => ({
  findOrCreateConversation: async (_db: unknown, _a: string, _u: string, contactId: string) => ({
    conversation: { id: `conv-${contactId}` },
  }),
}));

import { POST } from './route';

const post = (body: object) =>
  POST(new NextRequest('http://x/api', { method: 'POST', body: JSON.stringify({ campaign_id: 'camp', ...body }) }));
const promote = (winner: 'A' | 'B' = 'B') => post({ action: 'promote_winner', winner });
const variant = (key: string) => ({
  id: `v${key}`, campaign_id: 'camp', variant_key: key, body_text: `${key} text`, sent_count: 0, coupon_id: null,
});
const contact = (n: number) => ({ id: `k${n}`, account_id: 'a1', phone: `23760000000${n}`, name: `C${n}` });
const campaign = (status: string, over = {}) => ({
  id: 'camp', account_id: 'a1', status, holdout_percent: 0, split_ratio: 50, segment_id: null, winner_variant: null,
  winner_metric: 'reply_rate', variants: [variant('A'), variant('B')], ...over,
});
const sentTo = () => h.sendText.mock.calls.map(([m]) => m.to).sort();

beforeEach(() => {
  h.sendText.mockReset().mockResolvedValue({ messageId: 'wamid' });
  h.db = new FakeDb();
  h.db.seed('contacts', [contact(1), contact(2)]);
  h.db.seed('ab_campaign_variants', [variant('A'), variant('B')]);
});

describe('promote_winner', () => {
  const holdouts = (status = 'evaluating') => {
    h.db.seed('ab_campaigns', [campaign(status)]);
    h.db.seed('ab_campaign_recipients', [1, 2].map((n) => ({
      id: `r${n}`, campaign_id: 'camp', contact_id: `k${n}`, variant_key: 'holdout', status: 'pending', contact: contact(n),
    })));
  };

  it('messages each holdout contact once, however often it is clicked', async () => {
    holdouts();
    const [a, b] = await Promise.all([promote(), promote()]);
    expect([a.status, b.status]).toEqual([200, 200]);
    await promote();
    expect(sentTo()).toEqual(['237600000001', '237600000002']);
    expect(h.db.rows('ab_campaigns')[0]).toMatchObject({ status: 'completed', winner_variant: 'B' });
  });

  it('refuses a second, different winner and a campaign that never ran', async () => {
    holdouts();
    await promote('B');
    expect((await promote('A')).status).toBe(409);
    h.db.rows('ab_campaigns')[0].status = 'draft';
    expect((await promote('B')).status).toBe(409);
    expect(h.sendText).toHaveBeenCalledTimes(2);
  });

  it('leaves out whoever opted out since the launch', async () => {
    holdouts();
    h.db.seed('contact_tags', [{ contact_id: 'k1', tags: { name: 'Opted out' } }]);
    await promote();
    expect(sentTo()).toEqual(['237600000002']);
    expect(h.db.rows('ab_campaign_recipients')[0]).toMatchObject({ status: 'failed', sent_at: null });
  });
});

describe('results', () => {
  it('counts every held-out contact sent to, across simultaneous clicks', async () => {
    h.db.seed('ab_campaigns', [campaign('evaluating')]);
    h.db.seed('ab_campaign_recipients', [1, 2].map((n) => ({
      id: `r${n}`, campaign_id: 'camp', contact_id: `k${n}`, variant_key: 'holdout', status: 'pending', contact: contact(n),
    })));
    await Promise.all([promote(), promote(), promote()]);
    expect(h.db.rows('ab_campaign_variants').find((v) => v.id === 'vB')?.sent_count).toBe(2);
  });

  it('says how many people could not be reached, and why', async () => {
    h.db.seed('ab_campaigns', [campaign('draft')]);
    h.sendText.mockRejectedValue(new Error('this contact has not messaged you yet'));
    expect(await (await post({ action: 'launch' })).json()).toMatchObject({
      sentA: 0, sentB: 0, failed: 2, failureReason: 'this contact has not messaged you yet',
    });
    expect(h.db.rows('ab_campaign_variants').map((v) => v.sent_count)).toEqual([0, 0]);
  });
});

describe('launch', () => {
  it('sends to everyone who has not opted out and updates their threads', async () => {
    h.db.seed('contacts', [contact(3)]);
    h.db.seed('tags', [{ id: 't', account_id: 'a1', name: 'Opted out' }]);
    h.db.seed('contact_tags', [{ contact_id: 'k3', tag_id: 't', tags: { name: 'Opted out' } }]);
    h.db.seed('ab_campaigns', [campaign('draft')]);
    h.db.seed('conversations', [{ id: 'conv-k1', account_id: 'a1', contact_id: 'k1' }]);
    expect((await post({ action: 'launch' })).status).toBe(200);
    expect(sentTo()).toEqual(['237600000001', '237600000002']);
    expect(h.db.rows('conversations')[0].last_message_text).toMatch(/text$/);
  });

  it('can be launched again when the audience could not be worked out', async () => {
    h.db.seed('ab_campaigns', [campaign('draft')]);
    h.db.failNext = { table: 'tags', error: { message: 'down' } };
    expect((await post({ action: 'launch' })).status).toBe(500);
    expect(h.sendText).not.toHaveBeenCalled();
    expect(h.db.rows('ab_campaigns')[0].status).toBe('draft');
  });
});
