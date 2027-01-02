import Image from 'next/image';
import { Check } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';

import { SECTION_IDS } from './config';
import { Reveal } from './reveal';
import { screensFor } from './screens';
import { Container, SectionHeader } from './ui';

const PILLARS = [
  { id: 'answer', detail: 'answer' },
  { id: 'organise', detail: 'organise' },
  { id: 'grow', detail: 'follow' },
] as const;

const POINTS = ['Point1', 'Point2', 'Point3'] as const;

export async function Solution() {
  const t = await getTranslations('Landing.solution');
  const { details } = screensFor(await getLocale());

  return (
    <section
      id={SECTION_IDS.solutions}
      aria-labelledby="solutions-title"
      className="pb-24 sm:pb-32"
    >
      <Container>
        <SectionHeader
          id="solutions-title"
          eyebrow={t('eyebrow')}
          title={t('title')}
          intro={t('intro')}
        />
        <div className="mt-14 grid gap-4 lg:grid-cols-3">
          {PILLARS.map(({ id, detail }, index) => (
            <Reveal key={id} delay={index * 90} className="h-full">
              <article className="flex h-full flex-col rounded-[1.75rem] bg-(--lp-surface) p-2">
                <div className="overflow-hidden rounded-[1.35rem] border border-(--lp-line) bg-[#f6f7f9]">
                  <Image
                    src={details[detail]}
                    alt={t(`${id}Alt`)}
                    sizes="(min-width: 1024px) 23rem, 90vw"
                    className="aspect-[4/3] w-full object-cover object-left-top"
                  />
                </div>
                <div className="flex flex-1 flex-col p-5 sm:p-6">
                  <h3 className="lp-display text-2xl font-semibold tracking-[-0.025em]">
                    {t(`${id}Title`)}
                  </h3>
                  <p className="mt-3 leading-relaxed text-(--lp-muted)">
                    {t(`${id}Body`)}
                  </p>
                  <ul className="mt-6 space-y-3 border-t border-(--lp-line) pt-5 text-[0.9375rem]">
                    {POINTS.map((point) => (
                      <li key={point} className="flex gap-3">
                        <Check
                          aria-hidden="true"
                          className="mt-1 size-4 shrink-0 text-(--lp-accent)"
                        />
                        <span>{t(`${id}${point}`)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            </Reveal>
          ))}
        </div>
      </Container>
    </section>
  );
}
