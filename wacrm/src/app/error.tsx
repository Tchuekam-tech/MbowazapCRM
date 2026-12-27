'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[app-error]', error);
  }, [error]);

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background p-6 text-foreground">
      <Card className="surface-elevated w-full max-w-md border-border/90 bg-card py-6">
        <CardContent className="space-y-4 px-6 text-center">
          <div className="mx-auto flex size-10 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
            <AlertCircle className="size-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-heading text-lg font-semibold tracking-[-0.02em]">
              Something went wrong
            </h1>
            <p className="text-[13.5px] leading-relaxed text-muted-foreground">
              An unexpected error occurred while loading this page. You can retry or return to the dashboard.
            </p>
          </div>
          {error.digest && (
            <p className="rounded-md bg-muted px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
              Ref: {error.digest}
            </p>
          )}
          <div className="flex items-center justify-center gap-2.5 pt-2">
            <Button onClick={reset}>Try again</Button>
            <Button variant="outline" render={<Link href="/dashboard" />}>
              Dashboard
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
