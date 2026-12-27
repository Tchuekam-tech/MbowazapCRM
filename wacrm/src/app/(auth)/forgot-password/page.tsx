"use client";

import { useState } from "react";
import Link from "next/link";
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
import { MboWazapMark } from "@/components/icons/app-svg";
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2 } from "lucide-react";

export default function ForgotPasswordPage() {
  const t = useTranslations("ForgotPasswordPage");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const supabase = createClient();

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
    });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    setSuccess(true);
    setLoading(false);
  };

  if (success) {
    return (
      <AuthShell>
        <Card className="surface-elevated border-border/90 bg-card py-6">
          <CardHeader className="items-center justify-items-center px-6 text-center">
            <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-xl bg-success-soft text-success">
              <CheckCircle2 className="size-5" />
            </div>
            <CardTitle className="text-[19px] font-semibold tracking-[-0.02em] text-foreground">
              {t("checkEmailTitle")}
            </CardTitle>
            <CardDescription className="text-[13px] text-muted-foreground">
              {t.rich("checkEmailDesc", {
                email,
                strong: (chunks) => (
                  <span className="font-medium text-foreground">{chunks}</span>
                ),
              })}
            </CardDescription>
          </CardHeader>
          <CardContent className="px-6">
            <Link href="/login">
              <Button variant="outline" size="lg" className="w-full">
                {t("backToSignIn")}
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
            <MboWazapMark className="size-5" />
          </div>
          <CardTitle className="text-[19px] font-semibold tracking-[-0.02em] text-foreground">
            {t("title")}
          </CardTitle>
          <CardDescription className="text-[13px] text-muted-foreground">
            {t("desc")}
          </CardDescription>
        </CardHeader>

        <CardContent className="px-6">
          <form onSubmit={handleReset} className="flex flex-col gap-4">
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
              <Label htmlFor="email" className="text-xs font-medium text-foreground/85">
                {t("emailLabel")}
              </Label>
              <Input
                id="email"
                type="email"
                placeholder={t("emailPlaceholder")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                className="h-10"
              />
            </div>

            <Button type="submit" disabled={loading} size="lg" className="mt-1 w-full">
              {loading && <Loader2 className="size-4 animate-spin" />}
              {loading ? t("sending") : t("sendLink")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
