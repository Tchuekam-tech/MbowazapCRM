import type { Metadata } from "next";
import Link from "next/link";
import { MboWazapMark } from "@/components/icons/app-svg";
import { ModeToggle } from "@/components/layout/mode-toggle";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How MboWazap CRM collects, processes, protects, and deletes account and WhatsApp messaging data.",
  robots: { index: true, follow: true },
};

export default function PrivacyPolicyPage() {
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
            Privacy Policy
          </h1>
          <p className="mt-2 text-[13px] text-muted-foreground">
            Last updated: December 27, 2026
          </p>
        </div>

      <article className="space-y-8 text-sm leading-relaxed text-muted-foreground">
        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            1. Overview
          </h2>
          <p>
            MboWazap CRM (&ldquo;the Service&rdquo;) provides businesses with a
            shared WhatsApp customer inbox, contact and pipeline management,
            workflow automation, and optional AI reply assistance. This Privacy
            Policy describes how workspace administrators, team members, and
            end-user WhatsApp contacts&apos; data is handled.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            2. Information We Process
          </h2>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              <strong className="text-foreground">Workspace Account Data:</strong>{" "}
              name, email address, role, authentication credentials managed via
              Supabase Auth, and workspace configuration.
            </li>
            <li>
              <strong className="text-foreground">WhatsApp Messaging Data:</strong>{" "}
              contact phone numbers, display names, message content, timestamps,
              delivery statuses, reactions, and media attachments exchanged via
              the official Meta WhatsApp Cloud API or an authorized MboWazap
              gateway.
            </li>
            <li>
              <strong className="text-foreground">CRM &amp; Automation Data:</strong>{" "}
              contact tags, custom fields, pipeline deals, internal notes,
              broadcast logs, and workflow execution history created by the
              workspace.
            </li>
            <li>
              <strong className="text-foreground">Integration Credentials:</strong>{" "}
              API keys and platform access tokens (such as Meta Cloud API,
              Buffer, or bring-your-own AI provider keys) stored encrypted at
              rest with AES-256-GCM.
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            3. How Data Is Used
          </h2>
          <p>
            Data is processed strictly to deliver CRM functionality for the
            workspace: routing inbound and outbound WhatsApp conversations,
            maintaining conversation history, executing user-configured
            automations and flows, generating optional AI replies using the
            workspace&apos;s configured provider, and honoring contact opt-out
            requests (such as <code className="text-foreground">STOP</code>). We
            do not sell personal data to third parties.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            4. Sub-Processors &amp; Third-Party Services
          </h2>
          <p>
            Depending on workspace configuration, data may pass through
            infrastructure providers including Supabase (database, auth, and
            encrypted media storage), Meta Platforms (WhatsApp Cloud API), and
            any AI or social-scheduling provider explicitly connected by the
            workspace owner (e.g., Google Gemini, OpenAI, Anthropic, or Buffer).
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            5. Security &amp; Tenant Isolation
          </h2>
          <p>
            Workspace records are isolated via PostgreSQL Row-Level Security
            (RLS), encrypted in transit over TLS, and sensitive integration
            tokens are encrypted at rest with AES-256-GCM. Bridge traffic
            between the CRM and gateway is authenticated using HMAC-SHA256
            signatures with replay protection.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">
            6. Retention &amp; Data Deletion
          </h2>
          <p>
            Workspace owners control retention of contacts, conversations, and
            media and may delete individual records or request complete
            workspace erasure at any time. End-user contacts may opt out of
            automated messaging immediately by replying{" "}
            <code className="text-foreground">STOP</code>. For full deletion
            instructions, see our{" "}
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
        <Link href="/terms" className="hover:text-foreground">
          Terms of Service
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
