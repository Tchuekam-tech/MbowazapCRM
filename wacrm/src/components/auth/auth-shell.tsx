"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { MboWazapMark } from "@/components/icons/app-svg";
import { ModeToggle } from "@/components/layout/mode-toggle";

interface AuthShellProps {
  children: ReactNode;
  footer?: ReactNode;
}

/**
 * Architectural authentication canvas — quiet top brand header,
 * subtle neutral dot grid with soft vignette, and focused central card.
 */
export function AuthShell({ children, footer }: AuthShellProps) {
  return (
    <div className="relative flex min-h-[100dvh] flex-col bg-background">
      {/* Subtle neutral architectural grid masked smoothly at edges */}
      <div
        aria-hidden="true"
        className="auth-grid-bg pointer-events-none fixed inset-0 [mask-image:radial-gradient(ellipse_60%_50%_at_50%_40%,#000_25%,transparent_100%)]"
      />

      {/* Quiet minimal header */}
      <header className="relative z-10 flex h-14 items-center justify-between px-4 sm:px-6">
        <Link
          href="/login"
          className="flex items-center gap-2 text-foreground transition-opacity hover:opacity-80"
        >
          <span className="flex size-7 items-center justify-center rounded-lg bg-foreground text-background">
            <MboWazapMark className="size-4" />
          </span>
          <span className="text-[14px] font-semibold tracking-[-0.02em]">
            MboWazap CRM
          </span>
        </Link>
        <ModeToggle />
      </header>

      {/* Focused auth stage */}
      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-[404px] animate-in fade-in slide-in-from-bottom-2 duration-200">
          {children}
          {footer ? <div className="mt-5">{footer}</div> : null}
        </div>
      </main>
    </div>
  );
}
