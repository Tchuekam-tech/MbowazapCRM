import type { Metadata } from "next";
import Link from "next/link";
import { MboWazapMark } from "@/components/icons/app-svg";
import { ModeToggle } from "@/components/layout/mode-toggle";

export const metadata: Metadata = {
  title: "User Data Deletion",
  description:
    "How workspace users and WhatsApp contacts can request complete deletion of their data from MboWazap CRM.",
  robots: { index: true, follow: true },
};

export default function DataDeletionPage() {
  return (
    <div className="min-h-[100dvh] bg-background text-foreground">
      <header className="border-b border-border/80 bg-card/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-6">
          <Link href="/login" className="flex items-center gap-2 text-foreground">
            <span className="flex size-7 items-center justify-center rounded-lg bg-foreground text-background">
              <MboWazapMark className="size-4" />
            </span>
            <span className="text-[14px] font-semibold tracking-[-0.02em]">
              MboWazap CRM
            </span>
          </Link>
          <div className="flex items-center gap-2">
            <ModeToggle />
            <Link
              href="/login"
              className="inline-flex h-8.5 items-center rounded-lg border border-border/90 bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            >
              Back to App
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-6 py-12">
        <div className="mb-10 border-b border-border/80 pb-6">
          <p className="text-[11px] font-semibold tracking-[0.07em] text-muted-foreground uppercase">
            Legal
          </p>
          <h1 className="mt-1.5 font-heading text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">
            User Data Deletion Instructions
          </h1>
          <p className="mt-2 text-[13px] text-muted-foreground">
            Last updated: December 27, 2026
          </p>
        </div>

      <article className="space-y-8 text-sm leading-relaxed text-muted-foreground">
        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            1. For Workspace Owners &amp; Administrators
          </h2>
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              <strong className="text-foreground">Disconnect WhatsApp Channels:</strong>{" "}
              Sign in and open{" "}
              <strong className="text-foreground">
                Settings &rarr; WhatsApp / MboWazap Gateway
              </strong>{" "}
              to unlink your phone number and remove encrypted API tokens and
              linked-device session credentials.
            </li>
            <li>
              <strong className="text-foreground">Remove Contacts &amp; Conversations:</strong>{" "}
              Delete specific contacts from the{" "}
              <strong className="text-foreground">Contacts</strong> screen or
              via the <code className="text-foreground">/api/v1/contacts</code>{" "}
              endpoint. Associated messages, tags, and custom field values are
              removed according to workspace cascade rules.
            </li>
            <li>
              <strong className="text-foreground">Full Workspace Erasure:</strong>{" "}
              Workspace owners may request complete account and database erasure
              by contacting the system administrator of this MboWazap CRM
              deployment from the workspace owner&apos;s verified email address.
            </li>
          </ol>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            2. For WhatsApp End-User Contacts
          </h2>
          <p>
            If you messaged a business powered by MboWazap CRM and want your
            conversation history removed:
          </p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              Reply <code className="text-foreground">STOP</code> in the
              WhatsApp chat to immediately opt out of all automated replies and
              follow-up sequences.
            </li>
            <li>
              Request deletion of your contact profile and message records
              directly from the business you communicated with; the workspace
              administrator can permanently delete your contact record and
              associated media from the CRM.
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            3. Scope &amp; Timing of Deletion
          </h2>
          <p>
            Verified deletion requests remove contact records, conversation
            threads, uploaded chat media, AI knowledge documents, and gateway
            session credentials from active storage within 30 days, except where
            minimal opt-out suppression records or legal audit logs must be
            retained to honor your opt-out request.
          </p>
        </section>
      </article>

      <footer className="mt-12 flex flex-wrap gap-6 border-t border-border/80 pt-6 text-xs text-muted-foreground">
        <Link href="/privacy" className="hover:text-foreground">
          Privacy Policy
        </Link>
        <Link href="/terms" className="hover:text-foreground">
          Terms of Service
        </Link>
        <Link href="/login" className="hover:text-foreground">
          Sign In
        </Link>
      </footer>
      </main>
    </div>
  );
}
