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
      <head>
        <style>{`
          :root {
            --ge-bg: #f8f9fb;
            --ge-card: #ffffff;
            --ge-border: #e4e6eb;
            --ge-text: #18191c;
            --ge-muted: #666a73;
            --ge-accent: #2563eb;
          }
          @media (prefers-color-scheme: dark) {
            :root {
              --ge-bg: #111215;
              --ge-card: #181a1f;
              --ge-border: #2a2d35;
              --ge-text: #f3f4f6;
              --ge-muted: #9ca3af;
              --ge-accent: #3b82f6;
            }
          }
          body {
            margin: 0;
            min-height: 100dvh;
            display: flex;
            align-items: center;
            justify-content: center;
            background: var(--ge-bg);
            color: var(--ge-text);
            font-family: Inter, -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
            padding: 1.5rem;
            -webkit-font-smoothing: antialiased;
          }
        `}</style>
      </head>
      <body>
        <div
          style={{
            maxWidth: '25rem',
            width: '100%',
            padding: '1.75rem',
            borderRadius: '0.75rem',
            border: '1px solid var(--ge-border)',
            background: 'var(--ge-card)',
            textAlign: 'center',
          }}
        >
          <h1 style={{ fontSize: '1.0625rem', fontWeight: 600, letterSpacing: '-0.02em', margin: '0 0 0.5rem' }}>
            Application error
          </h1>
          <p style={{ fontSize: '0.84rem', lineHeight: 1.5, color: 'var(--ge-muted)', margin: '0 0 1.25rem' }}>
            A critical error prevented the application from rendering.
          </p>
          <div style={{ display: 'flex', gap: '0.625rem', justifyContent: 'center' }}>
            <button
              type="button"
              onClick={reset}
              style={{
                height: '2.25rem',
                padding: '0 1rem',
                borderRadius: '0.5rem',
                border: 'none',
                background: 'var(--ge-accent)',
                color: '#ffffff',
                fontSize: '0.84rem',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              Try again
            </button>
            <a
              href="/dashboard"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                height: '2.25rem',
                padding: '0 1rem',
                borderRadius: '0.5rem',
                border: '1px solid var(--ge-border)',
                color: 'var(--ge-text)',
                textDecoration: 'none',
                fontSize: '0.84rem',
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
