import Link from 'next/link';
import {
  ArrowRight,
  Fingerprint,
  Hand,
  KeyRound,
  Layers,
  MailX,
  Users,
} from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Reveal } from './reveal';
import { Container, SectionHeader } from './ui';

// Each entry describes something implemented in the repository.
const MEASURES = [
  { id: 'isolation', Icon: Layers },
  { id: 'encryption', Icon: KeyRound },
  { id: 'signed', Icon: Fingerprint },
  { id: 'roles', Icon: Users },
  { id: 'optOut', Icon: MailX },
  { id: 'human', Icon: Hand },
] as const;

export async function Trust() {
  const t = await getTranslations('Landing.trust');

  return (
    <section
      aria-labelledby="trust-title"
      className="bg-(--lp-surface) py-24 sm:py-32"
    >
      <Container>
        <SectionHeader
          id="trust-title"
          eyebrow={t('eyebrow')}
          title={t('title')}
          intro={t('intro')}
        />
        <Reveal>
          <ul className="mt-14 grid gap-x-12 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {MEASURES.map(({ id, Icon }) => (
              <li key={id} className="border-t border-(--lp-line) pt-6">
                <Icon
                  aria-hidden="true"
                  className="size-5 text-(--lp-accent)"
                  strokeWidth={1.6}
                />
                <h3 className="mt-4 font-semibold tracking-[-0.01em]">
                  {t(`${id}Title`)}
                </h3>
                <p className="mt-2 text-[0.9375rem] leading-relaxed text-(--lp-muted)">
                  {t(`${id}Body`)}
                </p>
              </li>
            ))}
          </ul>
        </Reveal>
        <Link
          href="/privacy"
          className="group mt-12 inline-flex items-center gap-2 rounded text-sm font-medium text-(--lp-accent)"
        >
          {t('privacyLink')}
          <ArrowRight
            aria-hidden="true"
            className="size-4 transition-transform duration-200 group-hover:translate-x-0.5"
          />
        </Link>
      </Container>
    </section>
  );
}
