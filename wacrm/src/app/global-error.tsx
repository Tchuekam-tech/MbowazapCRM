'use client';

import { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[global-error]', error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#f5f5f7',
          color: '#1d1d1f',
          fontFamily: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif',
          padding: '1.5rem',
        }}
      >
        <div
          style={{
            maxWidth: '26rem',
            width: '100%',
            padding: '2rem',
            borderRadius: '1.25rem',
            border: '1px solid rgba(0, 0, 0, 0.08)',
            backgroundColor: '#ffffff',
            boxShadow: '0 8px 30px rgba(0, 0, 0, 0.06)',
            textAlign: 'center',
          }}
        >
          <h1 style={{ fontSize: '1.125rem', fontWeight: 600, margin: '0 0 0.5rem' }}>
            Application error
          </h1>
          <p style={{ fontSize: '0.875rem', color: '#6e6e73', margin: '0 0 1.25rem' }}>
            A critical error prevented the application from rendering.
          </p>
          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
            <button
              type="button"
              onClick={reset}
              style={{
                padding: '0.55rem 1.1rem',
                borderRadius: '0.75rem',
                border: 'none',
                backgroundColor: '#0071e3',
                color: '#ffffff',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Try again
            </button>
            <a
              href="/dashboard"
              style={{
                padding: '0.55rem 1.1rem',
                borderRadius: '0.75rem',
                border: '1px solid rgba(0, 0, 0, 0.12)',
                color: '#1d1d1f',
                textDecoration: 'none',
                fontWeight: 500,
              }}
            >
              Dashboard
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
