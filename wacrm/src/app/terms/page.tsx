import type { Metadata } from "next";
import Link from "next/link";
import { MboWazapMark } from "@/components/icons/app-svg";
import { ModeToggle } from "@/components/layout/mode-toggle";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "Terms governing use of MboWazap CRM, WhatsApp messaging compliance, and automation features.",
  robots: { index: true, follow: true },
};

export default function TermsOfServicePage() {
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
            Terms of Service
          </h1>
          <p className="mt-2 text-[13px] text-muted-foreground">
            Last updated: December 27, 2026
          </p>
        </div>

      <article className="space-y-8 text-sm leading-relaxed text-muted-foreground">
        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            1. Acceptance of Terms
          </h2>
          <p>
            By accessing or operating MboWazap CRM (&ldquo;the Service&rdquo;),
            you agree to these Terms of Service and confirm that you are
            authorized to act on behalf of the business workspace you connect.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            2. WhatsApp &amp; Messaging Compliance
          </h2>
          <p>
            You are solely responsible for obtaining verifiable recipient
            opt-in before initiating outbound messages, honoring opt-out
            requests immediately, and complying with applicable telecommunications
            and privacy regulations as well as Meta&apos;s WhatsApp Business
            Messaging Policy and Commerce Policy. Sending unsolicited bulk spam
            or unlawful content is strictly prohibited.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            3. AI Automation &amp; Human Oversight
          </h2>
          <p>
            AI reply assistants, Jarvis autonomous cycles, and automated
            conversational flows generate outputs based on workspace-supplied
            knowledge bases and third-party AI models. Workspace administrators
            are responsible for reviewing configured prompts, business facts,
            and pricing information and for monitoring automated conversations.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            4. Account Security &amp; API Keys
          </h2>
          <p>
            You are responsible for safeguarding workspace credentials, team
            invitations, API keys, and connected third-party tokens. Notify the
            workspace administrator immediately if unauthorized access is
            suspected so keys and WhatsApp sessions can be revoked.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            5. Availability &amp; Limitation of Liability
          </h2>
          <p>
            The Service integrates with external platforms (including Meta
            WhatsApp, Supabase, AI model providers, and social schedulers) whose
            uptime and policy enforcement are outside our control. To the
            maximum extent permitted by law, the Service is provided
            &ldquo;as is&rdquo; without warranties of uninterrupted delivery.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            6. Termination &amp; Data Removal
          </h2>
          <p>
            You may disconnect WhatsApp channels and discontinue use at any
            time. Instructions for deleting account and messaging records are
            published on our{" "}
            <Link
              href="/data-deletion"
              className="font-medium text-foreground underline underline-offset-4"
            >
              User Data Deletion
            </Link>{" "}
            page.
          </p>
        </section>
      </article>

      <footer className="mt-12 flex flex-wrap gap-6 border-t border-border/80 pt-6 text-xs text-muted-foreground">
        <Link href="/privacy" className="hover:text-foreground">
          Privacy Policy
        </Link>
        <Link href="/data-deletion" className="hover:text-foreground">
          User Data Deletion
        </Link>
        <Link href="/login" className="hover:text-foreground">
          Sign In
        </Link>
      </footer>
      </main>
    </div>
  );
}
