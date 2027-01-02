import { getTranslations } from 'next-intl/server';

import { Reveal } from './reveal';
import { Container, SectionHeader } from './ui';

const PROBLEMS = [
  'scattered',
  'forgotten',
  'followUp',
  'organised',
  'repetition',
  'marketing',
] as const;

export async function Problem() {
  const t = await getTranslations('Landing.problem');

  return (
    <section aria-labelledby="problem-title" className="py-24 sm:py-32">
      <Container className="grid gap-12 lg:grid-cols-[0.85fr_1.15fr] lg:gap-20">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionHeader
            id="problem-title"
            eyebrow={t('eyebrow')}
            title={t('title')}
            intro={t('intro')}
          />
        </div>
        <ol className="border-t border-(--lp-line)">
          {PROBLEMS.map((id, index) => (
            <li key={id} className="border-b border-(--lp-line)">
              <Reveal className="grid grid-cols-[2.5rem_1fr] gap-x-4 py-7 sm:grid-cols-[4rem_1fr]">
                <span
                  aria-hidden="true"
                  className="pt-1 font-mono text-sm text-(--lp-muted)"
                >
                  {String(index + 1).padStart(2, '0')}
                </span>
                <div>
                  <h3 className="lp-display text-xl font-semibold tracking-[-0.02em] sm:text-2xl">
                    {t(`${id}Title`)}
                  </h3>
                  <p className="mt-2 leading-relaxed text-(--lp-muted)">
                    {t(`${id}Body`)}
                  </p>
                </div>
              </Reveal>
            </li>
          ))}
        </ol>
      </Container>
    </section>
  );
}
