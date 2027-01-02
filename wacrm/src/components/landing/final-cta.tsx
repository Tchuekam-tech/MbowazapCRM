import { getTranslations } from 'next-intl/server';

import { LOGIN_PATH, SIGNUP_PATH } from './config';
import { PillLink } from './ui';

export async function FinalCta() {
  const t = await getTranslations('Landing.cta');

  return (
    <section aria-labelledby="cta-title" className="px-3 sm:px-5">
      <div
        data-tone="dark"
        className="rounded-[2rem] bg-(--lp-ink) px-6 py-24 text-center text-white sm:py-32"
      >
        <h2
          id="cta-title"
          className="lp-display mx-auto max-w-4xl text-[clamp(2.5rem,6vw,5rem)] leading-[1.02] font-semibold tracking-[-0.045em] text-balance"
        >
          {t('title')}
        </h2>
        <p className="mx-auto mt-6 max-w-lg text-lg leading-relaxed text-pretty text-white/70">
          {t('body')}
        </p>
        <div className="mx-auto mt-10 flex max-w-xs flex-col justify-center gap-3 sm:max-w-none sm:flex-row">
          <PillLink href={SIGNUP_PATH}>{t('primary')}</PillLink>
          <PillLink href={LOGIN_PATH} variant="ghost">
            {t('secondary')}
          </PillLink>
        </div>
      </div>
    </section>
  );
}
