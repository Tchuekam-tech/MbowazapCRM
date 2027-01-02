'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Menu, X } from 'lucide-react';

import type { AppLocale } from '@/i18n/locales';
import { cn } from '@/lib/utils';

import { LOGIN_PATH, SIGNUP_PATH } from './config';
import { LanguageSelect } from './language-select';
import { Container, Logo } from './ui';

const MENU_ID = 'landing-menu';

export function SiteHeader({
  links,
  locale,
  labels,
}: {
  links: { href: string; label: string }[];
  locale: AppLocale;
  labels: {
    nav: string;
    home: string;
    login: string;
    signup: string;
    signupShort: string;
    openMenu: string;
    closeMenu: string;
    language: string;
  };
}) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;

    const root = document.documentElement;
    const behind = document.querySelectorAll(
      '[data-landing] > main, [data-landing] > footer'
    );
    root.style.overflow = 'hidden';
    behind.forEach((node) => node.setAttribute('inert', ''));
    menuRef.current?.querySelector('a')?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    // The menu has no desktop layout: close it if the window grows.
    const desktop = window.matchMedia('(min-width: 1024px)');
    const onResize = () => desktop.matches && setOpen(false);

    document.addEventListener('keydown', onKey);
    desktop.addEventListener('change', onResize);
    return () => {
      root.style.overflow = '';
      behind.forEach((node) => node.removeAttribute('inert'));
      document.removeEventListener('keydown', onKey);
      desktop.removeEventListener('change', onResize);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <header
      className={cn(
        'sticky top-0 z-40 border-b bg-(--lp-canvas) transition-colors duration-200',
        scrolled || open ? 'border-(--lp-line)' : 'border-transparent'
      )}
    >
      <Container className="flex h-16 items-center justify-between gap-2">
        <Link href="/" aria-label={labels.home} className="rounded-lg">
          <Logo />
        </Link>

        <nav aria-label={labels.nav} className="hidden lg:block">
          <ul className="flex items-center">
            {links.map((link) => (
              <li key={link.href}>
                <a
                  href={link.href}
                  className="rounded-full px-3.5 py-2 text-sm font-medium text-(--lp-muted) transition-colors hover:text-(--lp-ink)"
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex items-center gap-1.5">
          <LanguageSelect
            locale={locale}
            label={labels.language}
            className="hidden lg:inline-flex"
          />
          <Link
            href={LOGIN_PATH}
            className="hidden h-10 items-center rounded-full px-4 text-sm font-medium transition-colors hover:bg-black/[0.05] sm:inline-flex"
          >
            {labels.login}
          </Link>
          <Link
            href={SIGNUP_PATH}
            className="inline-flex h-10 items-center rounded-full bg-(--lp-ink) px-3.5 text-sm font-medium whitespace-nowrap text-white transition-colors hover:bg-black sm:px-4"
          >
            {/* Narrow phones get the short label so the header never overflows. */}
            <span className="min-[25rem]:hidden">{labels.signupShort}</span>
            <span className="hidden min-[25rem]:inline">{labels.signup}</span>
          </Link>
          <button
            ref={toggleRef}
            type="button"
            aria-expanded={open}
            aria-controls={MENU_ID}
            aria-label={open ? labels.closeMenu : labels.openMenu}
            onClick={() => setOpen((value) => !value)}
            className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border border-(--lp-line) bg-white lg:hidden"
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </Container>

      <div
        ref={menuRef}
        id={MENU_ID}
        hidden={!open}
        className="absolute inset-x-0 top-full h-[calc(100dvh-4rem)] overflow-y-auto bg-(--lp-canvas) lg:hidden"
      >
        <Container className="flex min-h-full flex-col pt-4 pb-8">
          <nav aria-label={labels.nav}>
            <ul>
              {links.map((link) => (
                <li key={link.href} className="border-b border-(--lp-line)">
                  <a
                    href={link.href}
                    onClick={close}
                    className="lp-display block py-4 text-2xl font-semibold tracking-[-0.02em]"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="mt-auto flex flex-col gap-3 pt-8">
            <LanguageSelect
              locale={locale}
              label={labels.language}
              className="self-start"
            />
            <Link
              href={SIGNUP_PATH}
              onClick={close}
              className="grid h-12 place-items-center rounded-full bg-(--lp-accent) font-medium text-white"
            >
              {labels.signup}
            </Link>
            <Link
              href={LOGIN_PATH}
              onClick={close}
              className="grid h-12 place-items-center rounded-full border border-(--lp-line) bg-white font-medium"
            >
              {labels.login}
            </Link>
          </div>
        </Container>
      </div>
    </header>
  );
}
