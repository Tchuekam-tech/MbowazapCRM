import type { Conversation, Message } from '@/types';

/** An optimistic bubble: shown before the server stored the message. */
const isOptimistic = (m: Message) => m.id.startsWith('temp-');

/**
 * Add a message the server stored to the open thread, in place of the
 * optimistic bubble it confirms. Other bubbles stay: one may still be
 * sending, and a failed one is the only trace of what the user wrote.
 */
export function addStoredMessage(thread: Message[], stored: Message): Message[] {
  if (thread.some((m) => m.id === stored.id)) return thread;
  if (stored.sender_type === 'agent') {
    const waiting = thread.filter(
      (m) => isOptimistic(m) && m.status !== 'failed' && m.content_type === stored.content_type
    );
    const confirmed =
      waiting.find((m) => (m.content_text ?? '') === (stored.content_text ?? '')) ?? waiting[0];
    if (confirmed) return thread.map((m) => (m === confirmed ? stored : m));
  }
  return [...thread, stored];
}

/**
 * Replace the open thread with what was just loaded, keeping what the
 * query could not return: failed bubbles, and messages that arrived while
 * it ran.
 */
export function mergeLoadedMessages(thread: Message[], loaded: Message[]): Message[] {
  const ids = new Set(loaded.map((m) => m.id));
  const newest = loaded.length > 0 ? Date.parse(loaded[loaded.length - 1].created_at) : -Infinity;
  const kept = thread.filter((m) => {
    if (isOptimistic(m)) return m.status === 'failed';
    return !ids.has(m.id) && Date.parse(m.created_at) >= newest;
  });
  if (kept.length === 0) return loaded;
  return [...loaded, ...kept].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

/** The list row after `message` was stored in its conversation. */
export function withLatestMessage(
  conversation: Conversation,
  message: Message,
  isOpen: boolean
): Conversation {
  return {
    ...conversation,
    last_message_text: message.content_text ?? '',
    last_message_at: message.created_at,
    // Our own messages are not something to read.
    unread_count: isOpen
      ? 0
      : conversation.unread_count + (message.sender_type === 'customer' ? 1 : 0),
  };
}

/** Latest activity first. */
export function byLatestActivity(a: Conversation, b: Conversation): number {
  const at = (c: Conversation) => Date.parse(c.last_message_at ?? c.created_at) || 0;
  return at(b) - at(a);
}
