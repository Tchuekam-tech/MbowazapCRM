/** Anchor ids shared by the header, the footer and the sections. */
export const SECTION_IDS = {
  product: 'product',
  solutions: 'solutions',
  howItWorks: 'how-it-works',
  pricing: 'pricing',
  faq: 'faq',
} as const;

export const SIGNUP_PATH = '/signup';
export const LOGIN_PATH = '/login';

// The request form the TchuekBot sales assistant already sends to prospects
// (antisnowflake-bot-main/lib/autoReplyManager.js).
const DEFAULT_ORDER_FORM_URL = 'https://tally.so/r/J9eWDX';

/** Where "Request this pack" goes. Set ORDER_FORM_URL to change it without a rebuild. */
export function getOrderFormUrl(): string {
  const configured = process.env.ORDER_FORM_URL?.trim();
  return configured?.startsWith('https://')
    ? configured
    : DEFAULT_ORDER_FORM_URL;
}

/** Same convention as app/sitemap.ts and app/robots.ts. */
export function getSiteUrl(): string {
  const raw = (
    process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
  ).trim();
  return raw.replace(/\/+$/, '');
}

// Packs and monthly prices as published in the bot's catalogue
// (antisnowflake-bot-main/settings.js). Only features the product or the team
// can deliver today are listed in the translations.
export const PLANS = [
  { id: 'starter', priceXaf: 25000, recommended: false },
  { id: 'business', priceXaf: 75000, recommended: true },
  { id: 'elite', priceXaf: 350000, recommended: false },
] as const;

export const PLAN_FEATURES = ['F1', 'F2', 'F3', 'F4', 'F5'] as const;

export const FAQ_IDS = [
  'connect',
  'gateway',
  'setup',
  'team',
  'ai',
  'automation',
  'integrations',
  'billing',
  'data',
] as const;
