import { beforeEach, describe, expect, it, vi } from 'vitest';

const flows = vi.hoisted(() => ({ dispatchInboundToFlows: vi.fn(), endActiveFlowRun: vi.fn() }));
const automations = vi.hoisted(() => ({ runAutomationsForTrigger: vi.fn() }));
const ai = vi.hoisted(() => ({ dispatchInboundToAiReply: vi.fn() }));
vi.mock('@/lib/flows/engine', () => flows);
vi.mock('@/lib/automations/engine', () => automations);
vi.mock('@/lib/ai/auto-reply', () => ai);
vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: vi.fn() }));
vi.mock('@/lib/marketing/drip-engine', () => ({
  handleMarketingInboundEffects: vi.fn().mockResolvedValue(undefined),
}));

import { FakeDb } from '@/lib/mbowazap/testing/fake-supabase';
import { dispatchInboundLifecycle, type InboundLifecycleParams } from './lifecycle';

const MENU = {
  kind: 'buttons',
  body: 'What do you need?',
  buttons: [{ id: 'price', title: 'Pricing' }, { id: 'stop', title: 'Stop' }],
};

let db: FakeDb;

beforeEach(() => {
  vi.clearAllMocks();
  flows.dispatchInboundToFlows.mockResolvedValue({ consumed: false });
  flows.endActiveFlowRun.mockResolvedValue(undefined);
  automations.runAutomationsForTrigger.mockResolvedValue(0);
  db = new FakeDb({ unique: { contact_tags: [['contact_id', 'tag_id']] } });
  db.seed('contacts', [{ id: 'k1', account_id: 'a1' }]);
});

const run = (text: string, over: Partial<InboundLifecycleParams> = {}) =>
  dispatchInboundLifecycle(db.client(), {
    accountId: 'a1',
    configOwnerUserId: 'u1',
    contactId: 'k1',
    conversationId: 'c1',
    messageId: 'in',
    contentType: 'text',
    contentText: text,
    interactiveReplyId: null,
    isFirstInboundMessage: false,
    wasContactCreated: false,
    ...over,
  });

const menuSent = () =>
  db.seed('messages', [
    {
      conversation_id: 'c1',
      sender_type: 'bot',
      message_id: 'out',
      interactive_payload: MENU,
      created_at: '2026-01-01T00:00:00.000Z',
    },
  ]);

const triggers = () => automations.runAutomationsForTrigger.mock.calls.map(([i]) => i.triggerType);
const tags = () => db.rows('contact_tags').map((t) => db.rows('tags').find((x) => x.id === t.tag_id)?.name);

describe('typed menu answers', () => {
  it('reach the flow with the option they pick, still as text', async () => {
    menuSent();
    await run('1');
    expect(flows.dispatchInboundToFlows.mock.calls[0][0].message).toEqual({
      kind: 'text',
      text: '1',
      reply_id: 'price',
      meta_message_id: 'in',
    });
  });

  it('fire interactive_reply, and the AI stays out when an automation answered', async () => {
    menuSent();
    automations.runAutomationsForTrigger.mockImplementation(async (i) =>
      i.triggerType === 'interactive_reply' ? 1 : 0
    );
    await run('Pricing');
    expect(triggers()).toContain('interactive_reply');
    expect(automations.runAutomationsForTrigger.mock.calls.at(-1)![0].context.interactive_reply_id).toBe('price');
    expect(ai.dispatchInboundToAiReply).not.toHaveBeenCalled();
  });

  it('go to the AI when nothing else answered them', async () => {
    menuSent();
    await run('1');
    expect(ai.dispatchInboundToAiReply).toHaveBeenCalledOnce();
  });
});

describe('opt-out requests', () => {
  it('tag the contact, end its flow and get no AI answer', async () => {
    await run('STOP');
    expect(tags()).toEqual(['Opted out']);
    expect(flows.endActiveFlowRun).toHaveBeenCalledWith('a1', 'k1', 'customer_opted_out');
    expect(ai.dispatchInboundToAiReply).not.toHaveBeenCalled();
    // A "stop" keyword automation can still confirm it.
    expect(triggers()).toContain('keyword_match');
  });

  it('are recorded whichever engine answers the number', async () => {
    await run('Stop', { replyEngines: false });
    expect(tags()).toEqual(['Opted out']);
  });

  it('are not read into a menu option called "Stop", a caption or a question', async () => {
    menuSent();
    await run('2');
    await run('stop');
    await run('stop', { contentType: 'image' });
    db.tables.delete('messages');
    await run('do you stop by on Sundays?');
    expect(tags()).toEqual([]);
  });

  it('never cost the customer the rest of the processing when recording fails', async () => {
    db.failNext = { table: 'tags', error: { message: 'down' } };
    await run('stop');
    expect(triggers()).toContain('new_message_received');
  });
});
