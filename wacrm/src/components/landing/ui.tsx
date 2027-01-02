import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';

import { MboWazapMark } from '@/components/icons/app-svg';
import { cn } from '@/lib/utils';

export function Container({
  className,
  ...props
}: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn('mx-auto w-full max-w-[75rem] px-5 sm:px-8', className)}
      {...props}
    />
  );
}

type Tone = 'light' | 'dark';

export function Eyebrow({
  children,
  tone = 'light',
}: {
  children: React.ReactNode;
  tone?: Tone;
}) {
  return (
    <p
      className={cn(
        'flex items-center gap-2 text-[0.8125rem] font-medium',
        tone === 'dark' ? 'text-white/70' : 'text-(--lp-muted)'
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-1.5 rounded-full',
          tone === 'dark' ? 'bg-[#6ea8ff]' : 'bg-(--lp-accent)'
        )}
      />
      {children}
    </p>
  );
}

export function SectionHeader({
  id,
  eyebrow,
  title,
  intro,
  tone = 'light',
  className,
}: {
  id: string;
  eyebrow: string;
  title: string;
  intro?: string;
  tone?: Tone;
  className?: string;
}) {
  return (
    <div className={cn('max-w-2xl', className)}>
      <Eyebrow tone={tone}>{eyebrow}</Eyebrow>
      <h2
        id={id}
        className="lp-display mt-5 text-[clamp(2rem,4.2vw,3.25rem)] leading-[1.06] font-semibold tracking-[-0.035em] text-balance"
      >
        {title}
      </h2>
      {intro ? (
        <p
          className={cn(
            'mt-5 max-w-xl text-[1.0625rem] leading-relaxed text-pretty sm:text-lg',
            tone === 'dark' ? 'text-white/70' : 'text-(--lp-muted)'
          )}
        >
          {intro}
        </p>
      ) : null}
    </div>
  );
}

const PILL_VARIANTS = {
  primary: {
    root: 'bg-(--lp-accent) text-white hover:bg-(--lp-accent-strong)',
    circle: 'bg-white text-(--lp-accent)',
  },
  ink: {
    root: 'bg-(--lp-ink) text-white hover:bg-black',
    circle: 'bg-white text-(--lp-ink)',
  },
  outline: {
    root: 'border border-(--lp-line) bg-white text-(--lp-ink) hover:border-black/25',
    circle: 'bg-(--lp-canvas) text-(--lp-ink)',
  },
  light: {
    root: 'bg-white text-(--lp-ink) hover:bg-white/90',
    circle: 'bg-(--lp-ink) text-white',
  },
  ghost: {
    root: 'border border-white/20 text-white hover:border-white/45',
    circle: 'bg-white/12 text-white',
  },
} as const;

/** Pill-shaped call to action with its arrow in a circle. */
export function PillLink({
  href,
  children,
  variant = 'primary',
  external = false,
  externalHint,
  className,
}: {
  href: string;
  children: React.ReactNode;
  variant?: keyof typeof PILL_VARIANTS;
  /** Opens in a new tab. */
  external?: boolean;
  /** Screen-reader note for external links. */
  externalHint?: string;
  className?: string;
}) {
  const styles = PILL_VARIANTS[variant];
  const classes = cn(
    'group inline-flex min-h-12 items-center justify-between gap-4 rounded-full py-1.5 pr-1.5 pl-6 text-[0.9375rem] font-medium transition-colors duration-200',
    styles.root,
    className
  );
  const Icon = external ? ArrowUpRight : ArrowRight;
  const content = (
    <>
      <span>{children}</span>
      <span
        aria-hidden="true"
        className={cn(
          'grid size-9 shrink-0 place-items-center rounded-full transition-transform duration-200 group-hover:translate-x-0.5',
          styles.circle
        )}
      >
        <Icon className="size-4" />
      </span>
    </>
  );

  if (external) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={classes}
      >
        {content}
        {externalHint ? (
          <span className="sr-only">({externalHint})</span>
        ) : null}
      </a>
    );
  }
  // Hash links stay plain anchors so smooth scrolling and history behave.
  if (href.startsWith('#')) {
    return (
      <a href={href} className={classes}>
        {content}
      </a>
    );
  }
  return (
    <Link href={href} className={classes}>
      {content}
    </Link>
  );
}

export function Logo({ tone = 'light' }: { tone?: Tone }) {
  return (
    <span className="flex items-center gap-2.5">
      <span
        className={cn(
          'grid size-8 place-items-center rounded-[0.625rem]',
          tone === 'dark'
            ? 'bg-white text-(--lp-ink)'
            : 'bg-(--lp-ink) text-white'
        )}
      >
        <MboWazapMark className="size-[1.125rem]" />
      </span>
      <span className="lp-display text-[1.0625rem] font-semibold tracking-[-0.02em]">
        MboWazap
      </span>
    </span>
  );
}
