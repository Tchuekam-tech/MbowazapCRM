import { getTranslations } from 'next-intl/server';

import { SECTION_IDS } from './config';
import { Reveal } from './reveal';
import { Container, SectionHeader } from './ui';

const STEPS = ['step1', 'step2', 'step3', 'step4'] as const;

export async function HowItWorks() {
  const t = await getTranslations('Landing.how');

  return (
    <section
      id={SECTION_IDS.howItWorks}
      aria-labelledby="how-title"
      className="py-24 sm:py-32"
    >
      <Container>
        <SectionHeader
          id="how-title"
          eyebrow={t('eyebrow')}
          title={t('title')}
        />
        <Reveal>
          <ol className="mt-14 grid gap-px overflow-hidden rounded-[1.75rem] bg-(--lp-line) sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((id, index) => (
              <li key={id} className="bg-(--lp-surface) p-7 lg:p-8">
                <span
                  aria-hidden="true"
                  className="lp-display text-6xl font-semibold tracking-[-0.05em] text-(--lp-accent)"
                >
                  {String(index + 1).padStart(2, '0')}
                </span>
                <h3 className="mt-10 text-lg font-semibold tracking-[-0.01em] lg:mt-20">
                  {t(`${id}Title`)}
                </h3>
                <p className="mt-2 text-[0.9375rem] leading-relaxed text-(--lp-muted)">
                  {t(`${id}Body`)}
                </p>
              </li>
            ))}
          </ol>
        </Reveal>
      </Container>
    </section>
  );
}
