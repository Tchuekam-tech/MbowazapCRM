import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import type { AppLocale } from '@/i18n/locales';

import { LOGIN_PATH, SIGNUP_PATH } from './config';
import { LanguageSelect } from './language-select';
import { Container, Logo } from './ui';

export async function SiteFooter({
  locale,
  productLinks,
}: {
  locale: AppLocale;
  productLinks: { href: string; label: string }[];
}) {
  const t = await getTranslations('Landing.footer');
  const nav = await getTranslations('Landing.nav');

  const columns = [
    { title: t('explore'), links: productLinks },
    {
      title: t('account'),
      links: [
        { href: LOGIN_PATH, label: nav('login') },
        { href: SIGNUP_PATH, label: nav('signup') },
      ],
    },
    {
      title: t('legal'),
      links: [
        { href: '/privacy', label: t('privacy') },
        { href: '/terms', label: t('terms') },
        { href: '/data-deletion', label: t('dataDeletion') },
      ],
    },
  ];

  return (
    <footer className="overflow-hidden pt-20">
      <Container>
        <div className="grid grid-cols-2 gap-x-6 gap-y-12 md:grid-cols-[1.6fr_1fr_1fr_1fr]">
          <div className="col-span-2 md:col-span-1">
            <Logo />
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-(--lp-muted)">
              {t('tagline')}
            </p>
            <LanguageSelect
              locale={locale}
              label={nav('language')}
              className="mt-4 -ml-3"
            />
          </div>
          {columns.map((column) => (
            <nav key={column.title} aria-label={column.title}>
              <h2 className="text-sm font-semibold">{column.title}</h2>
              <ul className="mt-4 space-y-3 text-sm">
                {column.links.map((link) => (
                  <li key={link.href}>
                    {link.href.startsWith('#') ? (
                      <a
                        href={link.href}
                        className="rounded text-(--lp-muted) transition-colors hover:text-(--lp-ink)"
                      >
                        {link.label}
                      </a>
                    ) : (
                      <Link
                        href={link.href}
                        className="rounded text-(--lp-muted) transition-colors hover:text-(--lp-ink)"
                      >
                        {link.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="mt-16 flex flex-col gap-2 border-t border-(--lp-line) pt-6 text-sm text-(--lp-muted) sm:flex-row sm:justify-between sm:gap-8">
          <p className="shrink-0">
            {t('rights', { year: String(new Date().getFullYear()) })}
          </p>
          <p className="sm:text-right">{t('disclaimer')}</p>
        </div>
      </Container>
      {/* Decorative wordmark, drawn by CSS so it is not read or treated as text. */}
      <div
        aria-hidden="true"
        data-word="MboWazap"
        className="lp-display mt-8 -mb-[0.2em] text-center text-[min(21vw,18rem)] leading-[0.85] font-semibold tracking-[-0.05em] whitespace-nowrap text-[#e4e4e1] select-none before:content-[attr(data-word)]"
      />
    </footer>
  );
}
