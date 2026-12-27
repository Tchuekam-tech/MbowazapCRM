import { describe, expect, it } from 'vitest';
import {
  isSupportedLocale,
  resolveLocale,
  SUPPORTED_LOCALES,
} from './locales';

describe('i18n locale resolution', () => {
  it('supports en, fr, es, pt, and ko', () => {
    expect([...SUPPORTED_LOCALES]).toEqual(['en', 'fr', 'es', 'pt', 'ko']);
    expect(isSupportedLocale('fr')).toBe(true);
    expect(isSupportedLocale('de')).toBe(false);
  });

  it('prefers valid cookie locale over env default', () => {
    expect(resolveLocale('fr', 'en')).toBe('fr');
    expect(resolveLocale('es', 'ko')).toBe('es');
  });

  it('falls back to valid env locale when cookie is missing or invalid', () => {
    expect(resolveLocale(undefined, 'fr')).toBe('fr');
    expect(resolveLocale('invalid', 'pt')).toBe('pt');
  });

  it('falls back to en when both cookie and env are invalid', () => {
    expect(resolveLocale(null, 'xx')).toBe('en');
    expect(resolveLocale('', undefined)).toBe('en');
  });
});
