import { GitBranch, Inbox, Sparkles, Workflow } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';

import { SECTION_IDS, SIGNUP_PATH } from './config';
import { screensFor } from './screens';
import { Screenshot } from './screenshot';
import { Container, Eyebrow, PillLink } from './ui';

const HIGHLIGHTS = [
  { id: 'inbox', Icon: Inbox },
  { id: 'pipeline', Icon: GitBranch },
  { id: 'ai', Icon: Sparkles },
  { id: 'automation', Icon: Workflow },
] as const;

export async function Hero() {
  const t = await getTranslations('Landing.hero');
  const highlights = await getTranslations('Landing.highlights');
  const { screens } = screensFor(await getLocale());

  return (
    <section aria-labelledby="hero-title" className="pt-12 sm:pt-16 lg:pt-20">
      <Container>
        <Eyebrow>{t('eyebrow')}</Eyebrow>
        <h1
          id="hero-title"
          className="lp-display mt-6 text-[clamp(2.75rem,7.2vw,6rem)] leading-[0.98] font-semibold tracking-[-0.045em] text-balance"
        >
          <span className="block">{t('titleLead')}</span>
          <span className="block text-(--lp-faint)">{t('titleRest')}</span>
        </h1>

        <div className="mt-8 grid gap-8 sm:mt-10 lg:grid-cols-[1.15fr_1fr] lg:items-end lg:gap-16">
          <p className="max-w-xl text-lg leading-relaxed text-pretty text-(--lp-muted) sm:text-xl">
            {t('subtitle')}
          </p>
          <div className="lg:justify-self-end">
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <PillLink href={SIGNUP_PATH}>{t('ctaPrimary')}</PillLink>
              <PillLink href={`#${SECTION_IDS.product}`} variant="outline">
                {t('ctaSecondary')}
              </PillLink>
            </div>
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-(--lp-muted)">
              {t('note')}
            </p>
          </div>
        </div>

        <figure className="mt-12 sm:mt-16">
          <div className="rounded-[1.75rem] bg-(--lp-stage) px-4 py-8 sm:px-8 sm:py-10 lg:rounded-[2.25rem] lg:px-16 lg:py-16">
            <Screenshot
              desktop={screens.inbox.desktop}
              phone={screens.inbox.phone}
              alt={t('imageAlt')}
              eager
            />
          </div>
          <figcaption className="mt-4 text-center text-sm text-(--lp-muted)">
            {t('caption')}
          </figcaption>
        </figure>

        <ul
          aria-label={highlights('label')}
          className="mt-16 grid border-t border-(--lp-line) sm:grid-cols-2 lg:grid-cols-4"
        >
          {HIGHLIGHTS.map(({ id, Icon }) => (
            <li
              key={id}
              className="border-b border-(--lp-line) py-7 sm:pr-8 lg:border-b-0 lg:border-l lg:px-7 lg:first:border-l-0 lg:first:pl-0"
            >
              <Icon
                aria-hidden="true"
                className="size-5 text-(--lp-accent)"
                strokeWidth={1.6}
              />
              <p className="mt-4 font-semibold tracking-[-0.01em]">
                {highlights(`${id}Title`)}
              </p>
              <p className="mt-1.5 text-[0.9375rem] leading-relaxed text-(--lp-muted)">
                {highlights(`${id}Body`)}
              </p>
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}
