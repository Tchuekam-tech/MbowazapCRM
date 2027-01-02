import { describe, expect, it } from 'vitest';

import { isSendKey } from './keyboard';

const press = (key: string, shiftKey = false, isComposing = false) =>
  isSendKey({ key, shiftKey, nativeEvent: { isComposing } });

describe('isSendKey', () => {
  it('sends on Enter only', () => {
    expect(press('Enter')).toBe(true);
    expect(press('Enter', true)).toBe(false);
    expect(press('a')).toBe(false);
  });

  it('does not send a word still being composed', () => {
    expect(press('Enter', false, true)).toBe(false);
  });
});
