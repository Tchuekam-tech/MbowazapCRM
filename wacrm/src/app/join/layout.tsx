import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AuthShell } from '@/components/auth/auth-shell';

export const metadata: Metadata = {
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default function JoinLayout({ children }: { children: ReactNode }) {
  return <AuthShell>{children}</AuthShell>;
}
