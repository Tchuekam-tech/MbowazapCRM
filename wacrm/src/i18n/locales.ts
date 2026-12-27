export const SUPPORTED_LOCALES = ['en', 'fr', 'es', 'pt', 'ko'] as const;

export type AppLocale = (typeof SUPPORTED_LOCALES)[number];

export const LOCALE_COOKIE = 'mbowazap_locale';

export const LOCALE_META: Record<
  AppLocale,
  { label: string; nativeLabel: string }
> = {
  en: { label: 'English', nativeLabel: 'English' },
  fr: { label: 'French', nativeLabel: 'Français' },
  es: { label: 'Spanish', nativeLabel: 'Español' },
  pt: { label: 'Portuguese', nativeLabel: 'Português' },
  ko: { label: 'Korean', nativeLabel: '한국어' },
};

export function isSupportedLocale(value: unknown): value is AppLocale {
  return (
    typeof value === 'string' &&
    (SUPPORTED_LOCALES as readonly string[]).includes(value)
  );
}

export function resolveLocale(
  cookieLocale?: string | null,
  envLocale: string | undefined = process.env.NEXT_PUBLIC_APP_LOCALE,
): AppLocale {
  if (isSupportedLocale(cookieLocale)) return cookieLocale;
  if (isSupportedLocale(envLocale)) return envLocale;
  return 'en';
}
