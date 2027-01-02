import Link from 'next/link';
import { Plus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { FAQ_IDS, SECTION_IDS } from './config';
import { Container, SectionHeader } from './ui';

export async function Faq() {
  const t = await getTranslations('Landing.faq');

  return (
    <section
      id={SECTION_IDS.faq}
      aria-labelledby="faq-title"
      className="pb-24 sm:pb-32"
    >
      <Container className="grid gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionHeader
            id="faq-title"
            eyebrow={t('eyebrow')}
            title={t('title')}
          />
          <p className="mt-8 flex flex-col items-start gap-3 text-sm font-medium">
            <Link
              href="/privacy"
              className="rounded text-(--lp-accent) underline underline-offset-4"
            >
              {t('privacyLink')}
            </Link>
            <Link
              href="/data-deletion"
              className="rounded text-(--lp-accent) underline underline-offset-4"
            >
              {t('deletionLink')}
            </Link>
          </p>
        </div>

        <div className="border-t border-(--lp-line)">
          {FAQ_IDS.map((id) => (
            <details key={id} className="group border-b border-(--lp-line)">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-[1.0625rem] font-medium">
                <h3>{t(`${id}Q`)}</h3>
                <span
                  aria-hidden="true"
                  className="grid size-8 shrink-0 place-items-center rounded-full bg-white transition-transform duration-200 group-open:rotate-45"
                >
                  <Plus className="size-4" />
                </span>
              </summary>
              <p className="max-w-2xl pb-6 leading-relaxed text-(--lp-muted)">
                {t(`${id}A`)}
              </p>
            </details>
          ))}
        </div>
      </Container>
    </section>
  );
}
