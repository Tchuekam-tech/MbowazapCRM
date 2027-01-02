import { afterEach, describe, expect, it, vi } from 'vitest';
import { brainForPairing, canUseDavila, effectiveBrain } from './davila';

describe('Davila access', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('gives a new number wacrm unless the account is listed', () => {
    vi.stubEnv('MBOWAZAP_DAVILA_ACCOUNT_IDS', '');
    expect(brainForPairing('shop', null)).toBe('wacrm');
    vi.stubEnv('MBOWAZAP_DAVILA_ACCOUNT_IDS', 'owner, other');
    expect(brainForPairing('shop', null)).toBe('wacrm');
    expect(brainForPairing('owner', null)).toBe('tchuekbot');
  });

  it('ignores the column default left by a Meta connection', () => {
    const meta = { provider: 'meta', mbowazap_brain: 'tchuekbot' };
    expect(brainForPairing('shop', meta)).toBe('wacrm');
  });

  it('keeps existing numbers as they are while no list is set', () => {
    vi.stubEnv('MBOWAZAP_DAVILA_ACCOUNT_IDS', '');
    const paired = { provider: 'mbowazap', mbowazap_brain: 'tchuekbot' };
    expect(brainForPairing('owner', paired)).toBe('tchuekbot');
    expect(effectiveBrain('owner', 'tchuekbot')).toBe('tchuekbot');
    expect(canUseDavila('owner', 'tchuekbot')).toBe(true);
    expect(canUseDavila('shop', 'wacrm')).toBe(false);
  });

  it('moves unlisted accounts off Davila once the list is set', () => {
    vi.stubEnv('MBOWAZAP_DAVILA_ACCOUNT_IDS', 'owner');
    expect(effectiveBrain('shop', 'tchuekbot')).toBe('wacrm');
    expect(effectiveBrain('owner', 'wacrm')).toBe('wacrm');
    expect(canUseDavila('owner', 'wacrm')).toBe(true);
    expect(canUseDavila('shop', 'tchuekbot')).toBe(false);
  });
});
