import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDb } from '@/lib/mbowazap/testing/fake-supabase';
import { SendMessageError } from '@/lib/whatsapp/transport/types';

const h = vi.hoisted(() => ({ sendText: vi.fn() }));
vi.mock('@/lib/whatsapp/transport', async () => ({
  ...(await import('@/lib/whatsapp/transport/types')),
  loadTransport: async () => ({
    provider: 'mbowazap',
    resolveTarget: ({ phone }: { phone: string }) => ({ target: phone, isPhone: true }),
    sendText: h.sendText,
  }),
}));
vi.mock('@/lib/ai/typing-simulator', () => ({
  loadAccountTypingConfig: async () => ({}),
  simulateHumanTyping: async () => {},
}));
vi.mock('@/lib/flows/admin-client', () => ({ hasServiceRoleKey: () => false, supabaseAdmin: vi.fn() }));

import { processActiveJarvisCampaigns, updateJarvisCampaign } from './campaign-engine';

let db: FakeDb;

const campaign = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  account_id: `acc-${id}`,
  created_by: 'u1',
  name: id,
  status: 'running',
  message_template: 'Hello {{name}}',
  min_delay_seconds: 1,
  max_delay_seconds: 1,
  simulate_typing: false,
  respect_quiet_hours: false,
  total_recipients: 2,
  sent_count: 0,
  failed_count: 0,
  next_send_at: null,
  lease_until: null,
  ...over,
});
const recipient = (campaignId: string, n: number, over: Record<string, unknown> = {}) => ({
  id: `${campaignId}-r${n}`,
  campaign_id: campaignId,
  account_id: `acc-${campaignId}`,
  recipient_name: `R${n}`,
  phone: `23760000000${n}`,
  company: null,
  position: n,
  status: 'pending',
  created_at: '2026-01-01T00:00:00Z',
  sent_at: null,
  ...over,
});
const status = (id: string) => db.rows('jarvis_campaign_recipients').find((r) => r.id === id)?.status;
const camp = (id: string) => db.rows('jarvis_campaigns').find((c) => c.id === id)!;
const tick = () => processActiveJarvisCampaigns(db.client());

beforeEach(() => {
  h.sendText.mockReset().mockResolvedValue({ messageId: 'wamid' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db = new FakeDb({ generated: { contacts: (r) => ({ phone_normalized: r.phone }) } });
  db.seed('jarvis_campaigns', [campaign('c1')]);
  db.seed('jarvis_campaign_recipients', [recipient('c1', 1), recipient('c1', 2)]);
});

describe('processActiveJarvisCampaigns', () => {
  it('sends one message per due step and frees the lease', async () => {
    expect((await tick()).sent).toBe(1);
    expect([status('c1-r1'), status('c1-r2')]).toEqual(['sent', 'pending']);
    expect(camp('c1')).toMatchObject({ status: 'running', sent_count: 1, lease_until: null });
  });

  it('never sends again when WhatsApp did not answer in time', async () => {
    h.sendText.mockRejectedValue(new SendMessageError('mbowazap_timeout', 'no answer', 504));
    await tick();
    expect(status('c1-r1')).toBe('failed');
    expect(camp('c1').status).toBe('paused');
    await updateJarvisCampaign(db.client(), 'acc-c1', 'c1', { action: 'resume' });
    h.sendText.mockResolvedValue({ messageId: 'wamid' });
    await tick();
    expect(h.sendText.mock.calls.map(([m]) => m.to)).toEqual(['237600000001', '237600000002']);
  });

  it('keeps the recipient when WhatsApp is disconnected', async () => {
    h.sendText.mockRejectedValue(new SendMessageError('mbowazap_session_not_connected', 'offline', 409));
    await tick();
    expect(status('c1-r1')).toBe('pending');
    expect(camp('c1').status).toBe('paused');
  });

  it('does not resend to someone a crashed worker was sending to', async () => {
    db.rows('jarvis_campaign_recipients')[0].status = 'sending';
    camp('c1').lease_until = '2026-01-01T00:00:00Z';
    await updateJarvisCampaign(db.client(), 'acc-c1', 'c1', { action: 'resume' });
    await tick();
    expect(status('c1-r1')).toBe('failed');
    expect(h.sendText.mock.calls.map(([m]) => m.to)).toEqual(['237600000002']);
  });

  it('pause and resume do not let a second worker in while one is sending', async () => {
    h.sendText.mockImplementationOnce(async () => {
      await updateJarvisCampaign(db.client(), 'acc-c1', 'c1', { action: 'pause' });
      await updateJarvisCampaign(db.client(), 'acc-c1', 'c1', { action: 'resume' });
      await tick();
      return { messageId: 'wamid' };
    });
    await tick();
    expect(h.sendText).toHaveBeenCalledOnce();
    expect([status('c1-r1'), status('c1-r2')]).toEqual(['sent', 'pending']);
    expect(camp('c1').lease_until).toBeNull();
  });

  it('skips people who opted out, and sends nothing when it cannot tell', async () => {
    db.seed('contacts', [{ id: 'k1', account_id: 'acc-c1', phone: '237600000001', phone_normalized: '237600000001' }]);
    db.seed('contact_tags', [{ contact_id: 'k1', tags: { name: 'Opted out' } }]);
    db.failNext = { table: 'contact_tags', error: { message: 'down' } };
    await tick();
    expect(status('c1-r1')).toBe('pending');
    expect(camp('c1')).toMatchObject({ status: 'running', lease_until: null, last_error: expect.stringContaining('down') });

    camp('c1').next_send_at = null;
    await tick();
    expect(status('c1-r1')).toBe('skipped');
    expect(h.sendText).not.toHaveBeenCalled();
  });

  it("one workspace's failure does not stop the others, nor end its campaign", async () => {
    db.seed('jarvis_campaigns', [campaign('c2')]);
    db.seed('jarvis_campaign_recipients', [recipient('c2', 3)]);
    db.failNext = { table: 'jarvis_campaign_recipients', op: 'select', error: { message: 'down' } };
    const stats = await tick();
    expect(camp('c1').status).toBe('running');
    expect(stats.sent).toBe(1);
    expect(status('c2-r3')).toBe('sent');
  });
});
