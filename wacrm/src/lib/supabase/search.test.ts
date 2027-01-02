import { describe, expect, it } from 'vitest';
import { containsAny, phoneSearchDigits } from './search';

describe('containsAny', () => {
  it('quotes the term, so commas and brackets stay part of it', () => {
    expect(containsAny(['name', 'email'], 'Doe, J (x)')).toBe(
      'name.ilike."%Doe, J (x)%",email.ilike."%Doe, J (x)%"'
    );
  });

  it('searches for wildcards, quotes and backslashes literally', () => {
    expect(containsAny(['name'], '50%_"\\')).toBe('name.ilike."%50\\\\%\\\\_\\"\\\\\\\\%"');
  });
});

describe('phoneSearchDigits', () => {
  it('reads a number however it is written', () => {
    expect(phoneSearchDigits('+237 6 70-00 (11)')).toBe('23767000' + '11');
    expect(phoneSearchDigits('677')).toBe('677');
  });

  it('leaves names and fragments alone', () => {
    for (const term of ['Ada 237', '12', '', 'a@b.c']) expect(phoneSearchDigits(term)).toBeNull();
  });
});
