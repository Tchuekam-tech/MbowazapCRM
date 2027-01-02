import type { KeyboardEvent } from 'react';

/**
 * True when Enter means "send". Shift+Enter is a new line, and while an
 * input method is composing (Korean, Japanese, Chinese) Enter only accepts
 * the word being written.
 */
export function isSendKey(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey'> & {
    nativeEvent: Pick<KeyboardEvent['nativeEvent'], 'isComposing'>;
  },
): boolean {
  return event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing;
}
