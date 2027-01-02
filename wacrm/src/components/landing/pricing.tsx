import Link from 'next/link';
import { Check } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { cn } from '@/lib/utils';

import {
  getOrderFormUrl,
  PLAN_FEATURES,
  PLANS,
  SECTION_IDS,
  SIGNUP_PATH,
} from './config';
import { Reveal } from './reveal';
import { Container, PillLink, SectionHeader } from './ui';

export async function Pricing() {
  const t = await getTranslations('Landing.pricing');
  const orderFormUrl = getOrderFormUrl();

  return (
    <section
      id={SECTION_IDS.pricing}
      aria-labelledby="pricing-title"
      className="py-24 sm:py-32"
    >
      <Container>
        <SectionHeader
          id="pricing-title"
          eyebrow={t('eyebrow')}
          title={t('title')}
          intro={t('intro')}
        />

        <ul className="mt-14 grid gap-4 lg:grid-cols-3">
          {PLANS.map((plan, index) => (
            <li key={plan.id}>
              <Reveal delay={index * 90} className="h-full">
                <div
                  data-tone={plan.recommended ? 'dark' : undefined}
                  className={cn(
                    'flex h-full flex-col rounded-[1.75rem] p-6 sm:p-8',
                    plan.recommended
                      ? 'bg-(--lp-ink) text-white'
                      : 'bg-(--lp-surface)'
                  )}
                >
                  <div className="flex min-h-7 items-center justify-between gap-3">
                    <h3 className="text-lg font-semibold">
                      {t(`${plan.id}Name`)}
                    </h3>
                    {plan.recommended ? (
                      <span className="rounded-full bg-(--lp-accent) px-3 py-1 text-xs font-medium">
                        {t('recommended')}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-6 flex flex-wrap items-baseline gap-x-2">
                    <span className="lp-display text-[2.25rem] leading-none font-semibold tracking-[-0.035em] sm:text-[2.5rem]">
                      {t(`${plan.id}Price`)}
                    </span>
                    <span
                      className={
                        plan.recommended ? 'text-white/70' : 'text-(--lp-muted)'
                      }
                    >
                      {t('perMonth')}
                    </span>
                  </p>
                  <p
                    className={cn(
                      'mt-4 text-[0.9375rem] leading-relaxed lg:min-h-[4.5rem]',
                      plan.recommended ? 'text-white/70' : 'text-(--lp-muted)'
                    )}
                  >
                    {t(`${plan.id}Audience`)}
                  </p>
                  <ul
                    className={cn(
                      'mt-6 mb-8 space-y-3 border-t pt-6 text-[0.9375rem]',
                      plan.recommended
                        ? 'border-white/15'
                        : 'border-(--lp-line)'
                    )}
                  >
                    {PLAN_FEATURES.map((feature) => (
                      <li key={feature} className="flex gap-3">
                        <Check
                          aria-hidden="true"
                          className={cn(
                            'mt-1 size-4 shrink-0',
                            plan.recommended
                              ? 'text-[#6ea8ff]'
                              : 'text-(--lp-accent)'
                          )}
                        />
                        <span>{t(`${plan.id}${feature}`)}</span>
                      </li>
                    ))}
                  </ul>
                  <PillLink
                    href={orderFormUrl}
                    external
                    externalHint={t('externalHint')}
                    variant={plan.recommended ? 'light' : 'ink'}
                    className="mt-auto w-full"
                  >
                    {t('cta')}
                  </PillLink>
                </div>
              </Reveal>
            </li>
          ))}
        </ul>

        <div className="mt-8 grid gap-4 text-sm leading-relaxed text-(--lp-muted) lg:grid-cols-2 lg:gap-16">
          <p>{t('note')}</p>
          <div>
            <p>{t('terms')}</p>
            <p className="mt-3">
              {t('selfServe')}{' '}
              <Link
                href={SIGNUP_PATH}
                className="font-medium text-(--lp-accent) underline underline-offset-4"
              >
                {t('selfServeLink')}
              </Link>
            </p>
          </div>
        </div>
      </Container>
    </section>
  );
}
