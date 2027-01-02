import { Inter_Tight } from 'next/font/google';

/** Display face for the marketing headlines; body text stays on the app's Inter. */
export const displayFont = Inter_Tight({
  // Only Latin is preloaded; other ranges still load if a page needs them.
  subsets: ['latin'],
  variable: '--font-display',
  display: 'swap',
});
