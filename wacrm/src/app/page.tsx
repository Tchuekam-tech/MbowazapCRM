import type { Metadata, Viewport } from 'next';
import { redirect, unstable_rethrow } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';

import { LandingPage } from '@/components/landing/landing-page';
import { createClient } from '@/lib/supabase/server';

const OPEN_GRAPH_LOCALES: Record<string, string> = {
  en: 'en_US',
  fr: 'fr_FR',
  es: 'es_ES',
  pt: 'pt_BR',
  ko: 'ko_KR',
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Landing.meta');
  const locale = await getLocale();
  const title = t('title');
  const description = t('description');

  return {
    title: { absolute: title },
    description,
    // The app is noindex by default; the marketing page is the exception.
    robots: { index: true, follow: true },
    alternates: { canonical: '/' },
    openGraph: {
      type: 'website',
      url: '/',
      siteName: 'MboWazap',
      locale: OPEN_GRAPH_LOCALES[locale] ?? 'en_US',
      title,
      description,
    },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export const viewport: Viewport = {
  themeColor: '#f4f4f2',
  colorScheme: 'light',
};

async function isSignedIn(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return Boolean(user);
  } catch (error) {
    unstable_rethrow(error);
    // Auth unavailable or not configured: the public page still works.
    return false;
  }
}

export default async function RootPage() {
  if (await isSignedIn()) redirect('/dashboard');
  return <LandingPage />;
}
