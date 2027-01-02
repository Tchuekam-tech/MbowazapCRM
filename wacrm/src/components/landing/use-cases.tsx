import { getTranslations } from 'next-intl/server';

import { Reveal } from './reveal';
import { Container, SectionHeader } from './ui';

const USE_CASES = ['small', 'sales', 'support', 'agencies', 'growing'] as const;

export async function UseCases() {
  const t = await getTranslations('Landing.useCases');

  return (
    <section aria-labelledby="use-cases-title" className="pb-24 sm:pb-32">
      <Container>
        <SectionHeader
          id="use-cases-title"
          eyebrow={t('eyebrow')}
          title={t('title')}
        />
        <ul className="mt-14 border-t border-(--lp-line)">
          {USE_CASES.map((id) => (
            <li
              key={id}
              className="border-b border-(--lp-line) transition-colors duration-200 hover:bg-white/60"
            >
              <Reveal className="grid gap-3 py-8 lg:grid-cols-[1fr_1.3fr_0.85fr] lg:items-baseline lg:gap-10 lg:px-4">
                <h3 className="lp-display text-2xl font-semibold tracking-[-0.025em] sm:text-[1.75rem]">
                  {t(`${id}Title`)}
                </h3>
                <p className="max-w-xl leading-relaxed text-(--lp-muted)">
                  {t(`${id}Body`)}
                </p>
                <p className="text-sm font-medium text-balance lg:text-right">
                  {t(`${id}Uses`)}
                </p>
              </Reveal>
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}
