import { describe, expect, it } from 'vitest';
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive';
import { formatInteractiveAsText } from '@/lib/whatsapp/transport/mbowazap';
import { FakeDb } from '@/lib/mbowazap/testing/fake-supabase';
import { matchTypedReply, resolveTypedReply } from './typed-reply';

const BUTTONS: InteractiveMessagePayload = {
  kind: 'buttons',
  body: 'What do you need?',
  buttons: [
    { id: 'price', title: 'Pricing' },
    { id: 'support', title: 'Talk to support' },
  ],
};

const LIST: InteractiveMessagePayload = {
  kind: 'list',
  body: 'Pick a pack',
  button_label: 'Packs',
  sections: [
    { title: 'Small', rows: [{ id: 'starter', title: 'Starter' }, { id: 'plus', title: 'Plus' }] },
    { title: 'Large', rows: [{ id: 'elite', title: 'Élite', description: 'Everything' }] },
  ],
};

describe('matchTypedReply', () => {
  it.each(['2', ' 2 ', '2.', '2)', '(2)', '#2', '2️⃣', '２', 'option 2', 'Choix 2', 'n° 2', '2. Talk to support', 'talk to SUPPORT', 'Talk to support!'])(
    'reads %j as the second button',
    (text) => expect(matchTypedReply(BUTTONS, text)).toBe('support')
  );

  it.each(['0', '3', '22', '2 please', '2. Pricing', 'support', 'hello', '', 'I have 2 questions'])(
    'does not guess from %j',
    (text) => expect(matchTypedReply(BUTTONS, text)).toBeNull()
  );

  it('numbers list rows across sections, the way the menu is sent', () => {
    expect(formatInteractiveAsText(LIST)).toContain('3. Élite');
    expect(matchTypedReply(LIST, '3')).toBe('elite');
    expect(matchTypedReply(LIST, '1')).toBe('starter');
  });

  it('prefers a label that is itself a number, and refuses ambiguous labels', () => {
    const sizes: InteractiveMessagePayload = {
      kind: 'buttons',
      body: 'Size?',
      buttons: [{ id: 'two', title: '2' }, { id: 'one', title: '1' }],
    };
    expect(matchTypedReply(sizes, '2')).toBe('two');
    const twins: InteractiveMessagePayload = {
      kind: 'buttons',
      body: 'Which?',
      buttons: [{ id: 'a', title: 'More' }, { id: 'b', title: 'More' }],
    };
    expect(matchTypedReply(twins, 'more')).toBeNull();
    expect(matchTypedReply(twins, '2')).toBe('b');
  });
});

describe('resolveTypedReply', () => {
  let clock = 0;
  const msg = (sender: string, over: Record<string, unknown> = {}) => ({
    conversation_id: 'c1',
    sender_type: sender,
    message_id: `m${clock}`,
    interactive_payload: null,
    reply_to_message_id: null,
    created_at: new Date(Date.UTC(2026, 0, 1) + clock++ * 1000).toISOString(),
    ...over,
  });
  const resolve = (rows: Record<string, unknown>[], text = '2') => {
    const db = new FakeDb();
    db.seed('messages', rows);
    return resolveTypedReply(db.client(), 'c1', 'in', text);
  };
  const menu = (over = {}) => msg('bot', { interactive_payload: BUTTONS, ...over });
  const answer = (over = {}) => msg('customer', { message_id: 'in', ...over });

  it('answers the last menu, even after a follow-up note or another customer message', async () => {
    expect(await resolve([menu(), answer()])).toBe('support');
    expect(await resolve([menu(), msg('bot'), answer()])).toBe('support');
    expect(await resolve([menu(), msg('customer'), answer()])).toBe('support');
  });

  it('leaves the answer to a later question alone', async () => {
    expect(await resolve([menu(), msg('customer'), msg('bot'), answer()])).toBeNull();
    expect(await resolve([msg('bot'), answer()])).toBeNull();
    expect(await resolve([menu({ conversation_id: 'c2' }), answer()])).toBeNull();
  });

  it('follows a quoted menu', async () => {
    const rows = [menu({ id: 'old' }), msg('customer'), msg('bot'), answer({ reply_to_message_id: 'old' })];
    expect(await resolve(rows)).toBe('support');
  });
});
