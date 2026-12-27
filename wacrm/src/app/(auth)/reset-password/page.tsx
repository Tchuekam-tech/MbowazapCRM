"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AuthShell } from "@/components/auth/auth-shell";
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, Loader2, Lock } from "lucide-react";

type SessionCheckState = "checking" | "ready" | "missing";

export default function ResetPasswordPage() {
  const router = useRouter();
  const t = useTranslations("ResetPasswordPage");
  const [sessionState, setSessionState] = useState<SessionCheckState>("checking");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    let active = true;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY" || (event === "SIGNED_IN" && session)) {
        setSessionState("ready");
      }
    });

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        setSessionState(data.session ? "ready" : "missing");
      })
      .catch(() => {
        if (active) setSessionState("missing");
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError(t("passwordTooShort"));
      return;
    }
    if (password !== confirm) {
      setError(t("passwordsMismatch"));
      return;
    }
    setLoading(true);
    try {
      const supabase = createClient();
      const { error: updErr } = await supabase.auth.updateUser({ password });
      if (updErr) {
        setError(updErr.message);
        return;
      }
      setDone(true);
      setTimeout(() => router.replace("/dashboard"), 1500);
    } finally {
      setLoading(false);
    }
  };

  if (done) {
    return (
      <AuthShell>
        <Card className="surface-elevated border-border/90 bg-card py-6">
          <CardHeader className="items-center justify-items-center px-6 text-center">
            <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-xl bg-success-soft text-success">
              <CheckCircle2 className="size-5" />
            </div>
            <CardTitle className="text-[19px] font-semibold tracking-[-0.02em] text-foreground">
              {t("doneTitle")}
            </CardTitle>
            <CardDescription className="text-[13px] text-muted-foreground">
              {t("doneDesc")}
            </CardDescription>
          </CardHeader>
          <CardContent className="px-6">
            <Link href="/dashboard">
              <Button size="lg" className="w-full">
                {t("continueDashboard")}
              </Button>
            </Link>
          </CardContent>
        </Card>
      </AuthShell>
    );
  }

  if (sessionState === "checking") {
    return (
      <AuthShell>
        <Card className="surface-elevated border-border/90 bg-card py-8">
          <CardContent className="flex flex-col items-center gap-3 text-center">
            <Loader2 className="size-5 animate-spin text-primary" />
            <p className="text-[13px] text-muted-foreground">{t("verifyingLink")}</p>
          </CardContent>
        </Card>
      </AuthShell>
    );
  }

  if (sessionState === "missing") {
    return (
      <AuthShell
        footer={
          <Link
            href="/login"
            className="flex items-center justify-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            {t("backToSignIn")}
          </Link>
        }
      >
        <Card className="surface-elevated border-border/90 bg-card py-6">
          <CardHeader className="items-center justify-items-center px-6 text-center">
            <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
              <AlertCircle className="size-5" />
            </div>
            <CardTitle className="text-[19px] font-semibold tracking-[-0.02em] text-foreground">
              {t("invalidLinkTitle")}
            </CardTitle>
            <CardDescription className="text-[13px] text-muted-foreground">
              {t("invalidLinkDesc")}
            </CardDescription>
          </CardHeader>
          <CardContent className="px-6">
            <Link href="/forgot-password">
              <Button size="lg" className="w-full">
                {t("requestNewLink")}
              </Button>
            </Link>
          </CardContent>
        </Card>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      footer={
        <Link
          href="/login"
          className="flex items-center justify-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          {t("backToSignIn")}
        </Link>
      }
    >
      <Card className="surface-elevated border-border/90 bg-card py-6">
        <CardHeader className="items-center justify-items-center px-6 text-center">
          <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-xl bg-foreground text-background">
            <Lock className="size-4.5" />
          </div>
          <CardTitle className="text-[19px] font-semibold tracking-[-0.02em] text-foreground">
            {t("title")}
          </CardTitle>
          <CardDescription className="text-[13px] text-muted-foreground">
            {t("desc")}
          </CardDescription>
        </CardHeader>

        <CardContent className="px-6">
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/8 px-3.5 py-2.5 text-[13px] leading-snug text-destructive"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="password" className="text-xs font-medium text-foreground/85">
                {t("newPasswordLabel")}
              </Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  className="h-10 pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute inset-y-0 right-0 flex w-10 cursor-pointer items-center justify-center rounded-r-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="confirm" className="text-xs font-medium text-foreground/85">
                {t("confirmPasswordLabel")}
              </Label>
              <div className="relative">
                <Input
                  id="confirm"
                  type={showConfirm ? "text" : "password"}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  className="h-10 pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((v) => !v)}
                  aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
                  className="absolute inset-y-0 right-0 flex w-10 cursor-pointer items-center justify-center rounded-r-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  {showConfirm ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>

            <Button type="submit" disabled={loading} size="lg" className="mt-1 w-full">
              {loading && <Loader2 className="size-4 animate-spin" />}
              {loading ? t("updating") : t("submit")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
