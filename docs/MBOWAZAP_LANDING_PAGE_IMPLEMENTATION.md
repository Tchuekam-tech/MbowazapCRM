# MboWazap landing page

The public home page of the web app, served at `/`. Signed-in users are still
sent to `/dashboard`. Built in `wacrm/` with the existing stack (Next.js,
Tailwind, next-intl, lucide icons, Base UI tabs). No new dependencies.

## Read this before publishing

1. **Merge and deploy pull request #32 (the audit repairs) first.** The page
   says each workspace's data is kept apart, and #32 contains the tenant
   isolation fixes behind that statement. Follow the deploy order in its
   description.
2. **Merging does not publish the page.** On 2027-01-02 the live CRM was still
   the build of 2026-12-29, although `main` had changed since. Redeploy it in
   Railway after merging. That also ships what reached `main` in between, so
   apply migration `062` to the database if it has not been applied.
3. **Open the order form link.** "Request this pack" goes to
   `https://tally.so/r/J9eWDX`, the form the bot sends. It could not be opened
   from the build environment.
4. **Confirm the packs.** The three prices match the bot's catalogue
   (`antisnowflake-bot-main/settings.js` and the cards in `catalog/`). The web
   app has no billing code and enforces no plan limits.
5. **Fix the bot's price cards.** They offer two WhatsApp numbers on Business
   and Google Calendar and Workspace sync on Business and Elite. The app has
   one number per workspace and no Google integration, so the page offers
   neither. Prospects will see the difference.

## Design decisions

- **Light palette of its own.** Warm grey canvas, near-black ink, one cobalt
  accent and two dark sections. It ignores the app's dark mode and accent
  settings, so every visitor sees the same page.
- **Type.** Inter Tight for headlines, the app's Inter for body text.
- **Visual language.** Large two-tone headline, pill buttons with an arrow
  circle, product screens on a solid colour stage, numbered editorial lists and
  an oversized wordmark in the footer. No gradients, glass effects, floating
  cards or emoji.
- **Real product screens.** Captured from this app running locally with
  fictional sample data. French visitors see the French interface, everyone
  else the English one. Wide screens get the desktop capture, phones get the
  phone capture.
- **Five languages** (en, fr, es, pt, ko), following the app's existing
  language cookie, with a selector in the header and footer.
- **Restrained motion.** Hover states, a short tab fade and scroll reveals for
  content below the fold only. Reduced-motion preferences are respected and the
  page reads normally without JavaScript.

## Sections

| Order | Section | Content |
| --- | --- | --- |
| 1 | Header | Product, Solutions, How it works, Pricing, FAQ, language, Log in, Create account |
| 2 | Hero | Headline, what it is and for whom, two buttons, inbox screen, four highlights |
| 3 | Problem | Six problems of selling on WhatsApp |
| 4 | Solution | Answer, Organise, Follow up and grow, each with a screen detail |
| 5 | Product | Tabs: Inbox, Contacts, Pipeline, AI assistant, Automation, Campaigns, Jarvis |
| 6 | How it works | Account, connect WhatsApp, add contacts and answers, sell |
| 7 | Use cases | Small businesses, sales, support, agencies, growing companies |
| 8 | Trust | Six measures that exist in the code, link to the privacy policy |
| 9 | Pricing | Starter, Business, Elite, with payment terms |
| 10 | FAQ | Nine questions, including the limits of the gateway |
| 11 | Final call to action | Create your account, Log in |
| 12 | Footer | Links, legal pages, language, "not affiliated with Meta" notice |

## Components

All in `wacrm/src/components/landing/`.

| File | Purpose |
| --- | --- |
| `landing-page.tsx` | Assembles the page |
| `site-header.tsx` | Sticky header and mobile menu (client) |
| `hero.tsx`, `problem.tsx`, `solution.tsx`, `showcase.tsx`, `how-it-works.tsx`, `use-cases.tsx`, `trust.tsx`, `pricing.tsx`, `faq.tsx`, `final-cta.tsx`, `site-footer.tsx` | One section each (server rendered) |
| `showcase-tabs.tsx` | Accessible product tabs (client) |
| `language-select.tsx` | Language selector (client) |
| `reveal.tsx` | Scroll reveal (client) |
| `screenshot.tsx`, `screens.ts`, `screens/` | Product screens and their frames |
| `ui.tsx` | Container, section header, pill button, logo |
| `structured-data.tsx` | Search engine data |
| `config.ts`, `fonts.ts`, `landing.css` | Shared values, display font, palette |

## Files changed outside that folder

| File | Change |
| --- | --- |
| `wacrm/src/app/page.tsx` | Was a redirect to `/dashboard`; now the landing page, still redirecting signed-in users |
| `wacrm/src/app/layout.tsx` | Adds `metadataBase`; keeps the landing copy out of what app pages send to the browser |
| `wacrm/src/app/sitemap.ts` | Adds `/` |
| `wacrm/src/app/opengraph-image.jpg`, `.alt.txt` | Social preview card (new) |
| `wacrm/messages/{en,fr,es,pt,ko}.json` | New `Landing` namespace only |
| `wacrm/.env.local.example` | Documents the optional `ORDER_FORM_URL` |

Authentication, database, API routes, the gateway and the CRM screens are
untouched.

## Where the buttons go

| Control | Destination |
| --- | --- |
| Create account / Create your account (header, menu, hero, final section) | `/signup` |
| "Create an account" under the packs | `/signup` |
| Log in (header, menu, final section, footer) | `/login` |
| See the product | `#product` |
| Navigation and footer links | `#product`, `#solutions`, `#how-it-works`, `#pricing`, `#faq` |
| Request this pack (three) | `ORDER_FORM_URL`, otherwise `https://tally.so/r/J9eWDX`, in a new tab |
| Privacy, Terms, Data deletion | `/privacy`, `/terms`, `/data-deletion` |

## SEO

- Own title and description in the visitor's language; indexable, while the app
  stays `noindex`.
- Canonical URL, Open Graph and Twitter card with a 1200×630 image (79 KB,
  small enough for WhatsApp previews). Addresses come from
  `NEXT_PUBLIC_SITE_URL`. The image is in English.
- Structured data: Organization, SoftwareApplication with the three XAF
  offers, and FAQPage.
- `/` added to the sitemap. `robots.txt` already allows it.
- One `h1`, ordered headings, landmarks, alt text and a skip link.

A crawler has no language cookie, so search engines index the default language
(`NEXT_PUBLIC_APP_LOCALE`). Separate indexed versions would need per-language
URLs.

## Performance and accessibility

Lighthouse on a local production build, so real network distance is not
included.

| | Mobile | Desktop |
| --- | --- | --- |
| Performance | 85 simulated, 87 with applied throttling | 99 |
| Accessibility / Best practices / SEO | 100 / 100 / 100 | 100 / 100 / 100 |
| Largest Contentful Paint | 4.3 s simulated, 2.1 s with applied throttling | 0.9 s |
| Layout shift | 0 | 0 |
| Blocking time | 80 ms simulated, 410 ms with applied throttling | 0 ms |

## Testing

- The CI steps for `wacrm` (lint, type check, tests, build) pass on Node 20
  from a clean checkout: 1397 tests, no lint errors (73 warnings that were
  there before).
- The same steps pass with `audit/bug-hunt-repairs` (at `8c8a4cc`) merged in:
  1557 tests, no merge conflicts.
- Screens reviewed at 1440, 1024, 820, 390 and 320 px.
- No sideways scrolling in any of the five languages at 320, 340, 360, 375,
  390, 400, 412, 640, 768, 1023, 1024, 1100, 1280 and 1920 px.
- 46 browser checks: mobile menu (scroll lock, focus, Escape, links), anchor
  navigation, all seven tabs with mouse and keyboard, FAQ, every internal link,
  external link attributes, language switch, no JavaScript, reduced motion,
  app dark mode, and the signed-in redirect.
- Chromium only. Not tested in Safari, Firefox or on a physical device.

## Where the claims come from

| Claim | Source |
| --- | --- |
| Cloud API or gateway (QR or pairing code), one number per workspace | `whatsapp_config` schema, MboWazap settings screen |
| Gateway is reply-only by default, no broadcasts or templates | `antisnowflake-bot-main/` bridge |
| AI with your own key, drafts, handover, reply limit | `src/lib/ai/` |
| Automation triggers named (new or first message, keyword, tag) | `src/lib/automations/` |
| AI stops auto-replying while a new-message or keyword automation is active | `src/lib/ai/auto-reply.ts` |
| Workspace isolation | Row level security in `supabase/migrations/` (see item 1 above) |
| AES-256-GCM token encryption | `src/lib/whatsapp/encryption.ts` |
| Signed gateway traffic with replay protection | `src/lib/mbowazap/signature.ts` |
| Roles | `src/lib/auth/roles.ts` |
| Opt-outs left out of campaigns | `src/lib/contacts/opt-out.ts` |
| REST API, webhooks, MCP server | `src/app/api/v1/`, `src/lib/webhooks/`, `wacrm/mcp-server/` |

## Left out on purpose

The repository has no customer testimonials or demo companies, so the page
shows none. These statements exist in the bot's sales messages but were not
published because the code does not support them or they could not be checked:

- "+12 businesses in Yaoundé already use MboWazap" (`flows/index.js`). Add it
  if it is true and those customers agree.
- A 7-day money-back guarantee (`flows/index.js`). Add it if you honour it.
- Payments through CinetPay (`flows/index.js`).
- Google Calendar and Workspace sync, and two WhatsApp numbers on Business
  (`lib/autoReplyManager.js` and the catalogue cards). See item 5 above.
- "No risk of being blocked", anti view-once and anti-delete
  (`flows/index.js`). The first is a promise nobody can keep.
- Delivery times (`settings.js`). Add them if the team can meet them.

## Remaining issues

Found while building the page, outside its scope, not changed:

- The currency picker has no XAF/FCFA (`src/lib/currency.ts`), so the screens
  show US dollars. Adding it and re-capturing would suit the market better.
- The flow builder canvas has zero height, so a flow's nodes do not show. The
  route sits in a wrapper without a height in the dashboard shell.
- The French screens show some English ("LEAD SCORE", "AI Analyze", "Next:",
  note dates), and much of Jarvis and Marketing Studio is untranslated.
- `237653683174`, which may be a real number, is used as an example in
  `growth-links-tab.tsx`, `mbowazap-config.tsx` and the pairing API.
- `/login` and `/signup` are listed in the sitemap but marked `noindex`.
- The bot's catalogue images are Git LFS pointers in a plain clone. Check that
  the deployed bot has the real files.

For the page itself:

- If `AI_MANAGED_MONTHLY_LIMIT` is on in production, soften the FAQ line saying
  the assistant needs your own API key.
- Screens show the interface on `main`. Re-capture them if it changes.

## Keeping it up to date

- **Copy:** the `Landing` namespace in `wacrm/messages/*.json`. The tests fail
  if a language misses a key.
- **Prices:** the text in `Landing.pricing` and the numbers in
  `components/landing/config.ts` (used by search engine data).
- **Screens:** replace the files in `components/landing/screens/{en,fr}/`,
  keeping the names.
- **Order form:** set `ORDER_FORM_URL` on the server. No rebuild needed.
