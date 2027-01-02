import { describe, expect, it } from 'vitest';
import type { Conversation, Message } from '@/types';
import { addStoredMessage, byLatestActivity, mergeLoadedMessages, withLatestMessage } from './realtime';

const msg = (id: string, over: Partial<Message> = {}): Message => ({
  id,
  conversation_id: 'c1',
  sender_type: 'agent',
  content_type: 'text',
  content_text: id,
  status: 'sent',
  created_at: '2026-01-01T10:00:00Z',
  ...over,
});
const ids = (thread: Message[]) => thread.map((m) => m.id);

describe('addStoredMessage', () => {
  it('replaces only the bubble it confirms', () => {
    const thread = [
      msg('temp-1', { content_text: 'one', status: 'sending' }),
      msg('temp-2', { content_text: 'two', status: 'sending' }),
    ];
    expect(ids(addStoredMessage(thread, msg('db', { content_text: 'two' })))).toEqual(['temp-1', 'db']);
  });

  it('leaves unsent and failed bubbles alone when the customer writes', () => {
    const thread = [msg('temp-1', { status: 'failed' }), msg('temp-2', { status: 'sending' })];
    expect(ids(addStoredMessage(thread, msg('in', { sender_type: 'customer' })))).toEqual([
      'temp-1',
      'temp-2',
      'in',
    ]);
  });

  it('never takes a failed bubble for the one that was stored', () => {
    const thread = [msg('temp-1', { content_text: 'hi', status: 'failed' })];
    expect(ids(addStoredMessage(thread, msg('db', { content_text: 'hi' })))).toEqual(['temp-1', 'db']);
  });

  it('confirms a bubble whose text the server wrote differently', () => {
    const thread = [msg('temp-1', { content_type: 'template', content_text: 'Hi', status: 'sent' })];
    const stored = msg('db', { content_type: 'template', content_text: 'Hi Ada' });
    expect(ids(addStoredMessage(thread, stored))).toEqual(['db']);
  });

  it('ignores a repeated event', () => {
    const thread = [msg('db')];
    expect(addStoredMessage(thread, msg('db'))).toBe(thread);
  });
});

describe('mergeLoadedMessages', () => {
  it('keeps failed bubbles and what arrived during the query, drops confirmed ones', () => {
    const thread = [
      msg('a'),
      msg('temp-1', { status: 'failed', created_at: '2026-01-01T10:01:00Z' }),
      msg('temp-2', { status: 'sent', created_at: '2026-01-01T10:02:00Z' }),
      msg('late', { created_at: '2026-01-01T10:03:00Z' }),
    ];
    const loaded = [msg('a'), msg('b', { created_at: '2026-01-01T10:02:01Z' })];
    expect(ids(mergeLoadedMessages(thread, loaded))).toEqual(['a', 'temp-1', 'b', 'late']);
  });
});

describe('the conversation list', () => {
  const conv = (id: string, over: Partial<Conversation> = {}) =>
    ({ id, unread_count: 2, created_at: '2026-01-01T00:00:00Z', ...over }) as Conversation;

  it('counts what the customer wrote as unread, not what we sent', () => {
    expect(withLatestMessage(conv('c'), msg('m', { sender_type: 'customer' }), false).unread_count).toBe(3);
    expect(withLatestMessage(conv('c'), msg('m', { sender_type: 'bot' }), false).unread_count).toBe(2);
    expect(withLatestMessage(conv('c'), msg('m', { sender_type: 'customer' }), true).unread_count).toBe(0);
  });

  it('puts the latest activity first, and a brand-new conversation by its creation', () => {
    const rows = [
      conv('old', { last_message_at: '2026-01-02T00:00:00Z' }),
      conv('new', { created_at: '2026-01-04T00:00:00Z' }),
      conv('mid', { last_message_at: '2026-01-03T00:00:00.5+00:00' }),
    ];
    expect(rows.sort(byLatestActivity).map((c) => c.id)).toEqual(['new', 'mid', 'old']);
  });
});
