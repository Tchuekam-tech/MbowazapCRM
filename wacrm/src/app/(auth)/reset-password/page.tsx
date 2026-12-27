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
import { ModeToggle } from "@/components/layout/mode-toggle";
import { AlertCircle, ArrowLeft, CheckCircle, Loader2, Lock } from "lucide-react";

type SessionCheckState = "checking" | "ready" | "missing";

export default function ResetPasswordPage() {
  const router = useRouter();
  const t = useTranslations("ResetPasswordPage");
  const [sessionState, setSessionState] = useState<SessionCheckState>("checking");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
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
      <div className="relative flex min-h-screen items-center justify-center bg-background px-4 py-12">
        <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
          <ModeToggle />
        </div>
        <Card className="apple-elevated w-full max-w-[420px] border-border/80 bg-card px-2 py-6">
          <CardHeader className="items-center text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-soft text-primary">
              <CheckCircle className="h-6 w-6" />
            </div>
            <CardTitle className="text-xl font-semibold tracking-tight text-foreground">
              {t("doneTitle")}
            </CardTitle>
            <CardDescription className="text-sm text-muted-foreground">
              {t("doneDesc")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/dashboard">
              <Button size="lg" className="w-full">
                {t("continueDashboard")}
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (sessionState === "checking") {
    return (
      <div className="relative flex min-h-screen items-center justify-center bg-background px-4 py-12">
        <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
          <ModeToggle />
        </div>
        <Card className="apple-elevated w-full max-w-[420px] border-border/80 bg-card px-2 py-8">
          <CardContent className="flex flex-col items-center gap-3 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">{t("verifyingLink")}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (sessionState === "missing") {
    return (
      <div className="relative flex min-h-screen items-center justify-center bg-background px-4 py-12">
        <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
          <ModeToggle />
        </div>
        <Card className="apple-elevated w-full max-w-[420px] border-border/80 bg-card px-2 py-6">
          <CardHeader className="items-center text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
              <AlertCircle className="h-6 w-6" />
            </div>
            <CardTitle className="text-xl font-semibold tracking-tight text-foreground">
              {t("invalidLinkTitle")}
            </CardTitle>
            <CardDescription className="text-sm text-muted-foreground">
              {t("invalidLinkDesc")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Link href="/forgot-password">
              <Button size="lg" className="w-full">
                {t("requestNewLink")}
              </Button>
            </Link>
            <Link
              href="/login"
              className="mt-2 flex items-center justify-center gap-2 text-sm text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" />
              {t("backToSignIn")}
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
        <ModeToggle />
      </div>
      <Card className="apple-elevated w-full max-w-[420px] border-border/80 bg-card px-2 py-6">
        <CardHeader className="items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-foreground text-background shadow-xs">
            <Lock className="h-5 w-5" />
          </div>
          <CardTitle className="text-xl font-semibold tracking-tight text-foreground">
            {t("title")}
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            {t("desc")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-400">
                {error}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="password" className="text-xs font-medium text-muted-foreground">
                {t("newPasswordLabel")}
              </Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
                className="h-10"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="confirm" className="text-xs font-medium text-muted-foreground">
                {t("confirmPasswordLabel")}
              </Label>
              <Input
                id="confirm"
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
                className="h-10"
              />
            </div>

            <Button type="submit" disabled={loading} size="lg" className="mt-2 w-full">
              {loading ? t("updating") : t("submit")}
            </Button>
          </form>

          <Link
            href="/login"
            className="mt-6 flex items-center justify-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            {t("backToSignIn")}
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
