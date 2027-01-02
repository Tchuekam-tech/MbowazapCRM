'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { ChevronDown, Globe } from 'lucide-react';

import {
  LOCALE_COOKIE,
  LOCALE_META,
  SUPPORTED_LOCALES,
  type AppLocale,
} from '@/i18n/locales';
import { cn } from '@/lib/utils';

function rememberLocale(locale: string) {
  // Same cookie the in-app language setting writes.
  document.cookie = `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

export function LanguageSelect({
  locale,
  label,
  className,
}: {
  locale: AppLocale;
  label: string;
  className?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <label className={cn('relative inline-flex items-center', className)}>
      <span className="sr-only">{label}</span>
      <Globe
        aria-hidden="true"
        className="pointer-events-none absolute left-3 size-4 text-(--lp-muted)"
      />
      <select
        key={locale}
        defaultValue={locale}
        disabled={pending}
        onChange={(event) => {
          rememberLocale(event.target.value);
          startTransition(() => router.refresh());
        }}
        className="field-sizing-content h-10 cursor-pointer appearance-none rounded-full bg-transparent pr-8 pl-9 text-sm font-medium text-(--lp-ink) transition-colors hover:bg-black/[0.05]"
      >
        {SUPPORTED_LOCALES.map((code) => (
          <option key={code} value={code}>
            {LOCALE_META[code].nativeLabel}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 size-3.5 text-(--lp-muted)"
      />
    </label>
  );
}
