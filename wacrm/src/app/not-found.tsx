import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export default function NotFound() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background p-6 text-foreground">
      <Card className="surface-elevated w-full max-w-md border-border/90 bg-card py-6">
        <CardContent className="space-y-4 px-6 text-center">
          <p className="font-mono text-xs font-medium tracking-widest text-muted-foreground uppercase">
            404
          </p>
          <div className="space-y-1.5">
            <h1 className="font-heading text-lg font-semibold tracking-[-0.02em]">
              Page not found
            </h1>
            <p className="text-[13.5px] leading-relaxed text-muted-foreground">
              The page you are looking for does not exist or has been moved.
            </p>
          </div>
          <div className="pt-2">
            <Button render={<Link href="/dashboard" />}>
              Back to Dashboard
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
