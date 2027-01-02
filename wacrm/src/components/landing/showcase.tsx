import { Check } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';

import { SECTION_IDS } from './config';
import { SCREEN_IDS, screensFor } from './screens';
import { Screenshot } from './screenshot';
import { ShowcaseTabs } from './showcase-tabs';
import { Container, SectionHeader } from './ui';

const POINTS = ['Point1', 'Point2', 'Point3'] as const;

export async function Showcase() {
  const t = await getTranslations('Landing.showcase');
  const { screens } = screensFor(await getLocale());

  const tabs = SCREEN_IDS.map((id) => ({
    id,
    label: t(`${id}Label`),
    content: (
      <div>
        <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
          <div>
            <h3 className="lp-display text-2xl font-semibold tracking-[-0.025em] text-balance sm:text-3xl">
              {t(`${id}Title`)}
            </h3>
            <p className="mt-3 max-w-lg leading-relaxed text-white/70">
              {t(`${id}Body`)}
            </p>
          </div>
          <ul className="space-y-3 text-[0.9375rem] lg:pt-1.5">
            {POINTS.map((point) => (
              <li key={point} className="flex gap-3">
                <Check
                  aria-hidden="true"
                  className="mt-1 size-4 shrink-0 text-[#6ea8ff]"
                />
                <span>{t(`${id}${point}`)}</span>
              </li>
            ))}
          </ul>
        </div>
        <Screenshot
          desktop={screens[id].desktop}
          phone={screens[id].phone}
          alt={t(`${id}Alt`)}
          className="mt-10"
        />
      </div>
    ),
  }));

  return (
    <section
      id={SECTION_IDS.product}
      data-tone="dark"
      aria-labelledby="product-title"
      className="bg-(--lp-ink) py-24 text-white sm:py-32"
    >
      <Container>
        <SectionHeader
          id="product-title"
          tone="dark"
          eyebrow={t('eyebrow')}
          title={t('title')}
          intro={t('intro')}
        />
        <ShowcaseTabs label={t('tabsLabel')} tabs={tabs} />
      </Container>
    </section>
  );
}
