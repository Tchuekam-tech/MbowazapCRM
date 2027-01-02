import { getLocale, getTranslations } from 'next-intl/server';

import type { AppLocale } from '@/i18n/locales';

import { SECTION_IDS } from './config';
import { Faq } from './faq';
import { FinalCta } from './final-cta';
import { displayFont } from './fonts';
import { Hero } from './hero';
import { HowItWorks } from './how-it-works';
import { Pricing } from './pricing';
import { Problem } from './problem';
import { Showcase } from './showcase';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';
import { Solution } from './solution';
import { StructuredData } from './structured-data';
import { Trust } from './trust';
import { UseCases } from './use-cases';

import './landing.css';

export async function LandingPage() {
  const locale = (await getLocale()) as AppLocale;
  const t = await getTranslations('Landing.nav');

  const links = [
    { href: `#${SECTION_IDS.product}`, label: t('product') },
    { href: `#${SECTION_IDS.solutions}`, label: t('solutions') },
    { href: `#${SECTION_IDS.howItWorks}`, label: t('howItWorks') },
    { href: `#${SECTION_IDS.pricing}`, label: t('pricing') },
    { href: `#${SECTION_IDS.faq}`, label: t('faq') },
  ];

  return (
    <div data-landing="" className={`${displayFont.variable} min-h-dvh`}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-(--lp-ink) focus:px-5 focus:py-3 focus:text-sm focus:font-medium focus:text-white"
      >
        {t('skipToContent')}
      </a>
      <SiteHeader
        links={links}
        locale={locale}
        labels={{
          nav: t('label'),
          home: t('home'),
          login: t('login'),
          signup: t('signup'),
          signupShort: t('signupShort'),
          openMenu: t('openMenu'),
          closeMenu: t('closeMenu'),
          language: t('language'),
        }}
      />
      <main id="main" tabIndex={-1} className="outline-none">
        <Hero />
        <Problem />
        <Solution />
        <Showcase />
        <HowItWorks />
        <UseCases />
        <Trust />
        <Pricing />
        <Faq />
        <FinalCta />
      </main>
      <SiteFooter locale={locale} productLinks={links} />
      <StructuredData />
    </div>
  );
}
