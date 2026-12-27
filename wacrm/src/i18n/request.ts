import { cookies } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { LOCALE_COOKIE, resolveLocale, type AppLocale } from './locales';

async function loadMessages(locale: AppLocale) {
  switch (locale) {
    case 'fr':
      return (await import('../../messages/fr.json')).default;
    case 'es':
      return (await import('../../messages/es.json')).default;
    case 'pt':
      return (await import('../../messages/pt.json')).default;
    case 'ko':
      return (await import('../../messages/ko.json')).default;
    case 'en':
    default:
      return (await import('../../messages/en.json')).default;
  }
}

export default getRequestConfig(async () => {
  let cookieLocale: string | undefined;
  try {
    const cookieStore = await cookies();
    cookieLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  } catch {
    // Static prerendering has no request cookies — fall back cleanly to env default.
  }

  const locale = resolveLocale(cookieLocale);
  const messages = await loadMessages(locale);

  return {
    locale,
    messages,
  };
});
