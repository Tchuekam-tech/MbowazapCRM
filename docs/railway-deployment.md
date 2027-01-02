# Railway Two-Service Deployment Guide (MboWazapCRM)

MboWazapCRM consists of two separate runtime services:

| Service | Source Directory | Dockerfile | Port | Health Check | Storage |
|---|---|---|---|---|---|
| `MbowazapCRM` | `wacrm/` (or repo root) | `wacrm/Dockerfile` (and root `Dockerfile`) | `3000` | `/api/health` | Stateless (Supabase) |
| `mbowazap-bot` | `antisnowflake-bot-main/` | `antisnowflake-bot-main/Dockerfile` | `8080` | `/health` | Persistent volume at `/app/data` |

## 1. Environment Variables

### `MbowazapCRM` (Next.js CRM UI & Gateway API)
- `PORT=3000`
- `HOSTNAME=::`
- `NODE_ENV=production`
- `NEXT_PUBLIC_SUPABASE_URL` — Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase anon/publishable key
- `SUPABASE_SERVICE_ROLE_KEY` — **Required** (set directly in Railway Variables; needed for `/api/mbowazap/events`, webhooks, and RLS-bypassing automation writes)
- `ENCRYPTION_KEY` — 64-char hex key (`openssl rand -hex 32`)
- `NEXT_PUBLIC_SITE_URL` — Public HTTPS URL (`https://<your-crm-domain>`)
- `NEXT_PUBLIC_APP_LOCALE` — Default locale (`en`, `es`, `fr`, `ko`, or `pt`)
- `MBOWAZAP_SECRET` — Shared HMAC secret (must match `mbowazap-bot`)
- `MBOWAZAP_BOT_URL` — Private Railway internal URL for the bot (`http://mbowazap-bot.railway.internal:8080`)
- `GEMINI_API_KEY` and `AI_MANAGED_MONTHLY_LIMIT` — Offer your AI key to businesses without one, capped at this many AI calls per business per month. Use a plain whole number such as `500`; empty or anything else means not offered, and only the accounts in `MBOWAZAP_DAVILA_ACCOUNT_IDS` use your key. There is no overall cap across businesses. Apply migration `062_managed_ai_quota.sql` first
- `MBOWAZAP_DAVILA_ACCOUNT_IDS` — Account ids (comma separated) allowed to use Davila, which sells the platform owner's own packs. Other accounts reply with their own CRM AI. With `AUTOMATION_CRON_SECRET` set, Davila is switched off on the bot within about a minute of an account leaving the list

### `mbowazap-bot` (TchuekBot Baileys Gateway)
- `PORT=8080`
- `HOST=::`
- `NODE_ENV=production`
- `OWNER_NUMBER` — WhatsApp owner number digits
- `MBOWAZAP_SECRET` — Shared HMAC secret (must match `MbowazapCRM`)
- `WACRM_URL` — Public or private URL of `MbowazapCRM` (e.g., `http://MbowazapCRM.railway.internal:3000` or `https://<your-crm-domain>`)

## 2. Database Migrations

Apply the latest migrations in Supabase SQL Editor:
- `wacrm/supabase/migrations/047_mbowazap_events_rls.sql` (locks down `mbowazap_events` with RLS)
- `wacrm/supabase/migrations/048_ai_gemini_provider.sql` (enables Gemini 2.5 Flash provider)
- `wacrm/supabase/migrations/049_marketing_growth_suite.sql` (enables Growth Links, Lead Intelligence, Smart Segments, Drip Sequences, A/B Campaigns, and Promo Coupons)
- `wacrm/supabase/migrations/050_performance_hardening_and_indexes.sql` (adds composite performance indexes and fast single-roundtrip dashboard RPCs)
- `wacrm/supabase/migrations/051_buffer_omnichannel.sql` (adds encrypted Buffer API integration, synced social channels/posts, and Omnichannel Digital Presence Analytics)
- `wacrm/supabase/migrations/052_autonomous_jarvis_and_knowledge_hub.sql` (adds 24/7 Autonomous Jarvis Employee, Company DNA profile, multi-source Knowledge Hub with website crawler & doc uploads, and human typing simulation controls)
- `wacrm/supabase/migrations/053_production_hardening.sql` (locks down `record_growth_link_click`, hardens dashboard RPC `search_path`/grants, adds `contacts.growth_link_id` FK, drops duplicate indexes — bundled with 047–053 in `wacrm/supabase/APPLY_TO_PRODUCTION_047_TO_053.sql`)
- `wacrm/supabase/migrations/054_jarvis_outreach_campaigns.sql` (adds `jarvis_campaigns` and `jarvis_campaign_recipients` tables — also in `wacrm/supabase/APPLY_TO_PRODUCTION_054.sql`)
- `wacrm/supabase/migrations/055_section2_templates_broadcasts_rpc.sql` (switches `message_templates` uniqueness to `(account_id, name, language)`, adds scheduled broadcast sweep index, and adds `get_response_time_summary_fast` RPC — also in `wacrm/supabase/APPLY_TO_PRODUCTION_055.sql`)
- `wacrm/supabase/migrations/056_security_advisor_hardening.sql` (pins `search_path` on helper/trigger functions and revokes `PUBLIC`/`anon`/`authenticated` EXECUTE on internal `SECURITY DEFINER` RPCs)
- `wacrm/supabase/migrations/057_video_studio_buffer.sql` (adds Video Studio publishing and performance tracking)
- `wacrm/supabase/migrations/058_production_security_and_integrity.sql` (hardens profiles, account ownership, invitations and tenant isolation)
- `wacrm/supabase/migrations/059_production_access_hardening.sql` (adds explicit table grants and tightens storage and profile access)
- `wacrm/supabase/migrations/060_broadcast_delivery_lease.sql` (stops a broadcast being resumed while it is still sending)
- `wacrm/supabase/migrations/061_atomic_graph_saves.sql` (saves automations and flows in one transaction)
- `wacrm/supabase/migrations/062_managed_ai_quota.sql` (adds the monthly allowance for businesses on your AI key)
- `wacrm/supabase/migrations/063_tenant_reference_hardening.sql` (stops a workspace claiming another one's WhatsApp number or contacts, and lets contacts with linked deals be deleted). **Deploy the CRM first, then apply it**: older CRM builds cannot save a WhatsApp connection once it is in place
- `wacrm/supabase/migrations/064_profile_email_and_tag_search.sql` (keeps a member's shown email in step with the one they sign in with, and fixes contact search with a tag selected). Can be applied before or after the deploy

## 3. Always-Up & Ultra-Fast Server Hardening

- **Unified Cron Endpoint**: Set `AUTOMATION_CRON_SECRET` on **both** `MbowazapCRM` and `mbowazap-bot`. Because `mbowazap-bot` runs 24/7 as a persistent container, its built-in resilience monitor automatically pings `WACRM_URL/api/health` every 4 minutes (preventing cold starts) and calls `WACRM_URL/api/cron/tick` every 60 seconds to execute due Drip Sequences, delayed Automations, and Flow timeouts without requiring an external cron service.
- **Live Server Telemetry**: Visit **Marketing Studio → Server Health** or query `GET /api/system/status` (authenticated) or `GET /api/health?deep=1` (with `x-cron-secret`) to monitor Supabase latency, CRM cache hit rate, bot event-loop lag, memory usage, and active WhatsApp sockets.

## 4. Post-Deploy Verification

- CRM health: `curl https://<your-crm-domain>/api/health` -> `200 {"ok":true,"service":"wacrm",...}`
- CRM login UI: open `https://<your-crm-domain>/` -> redirects to `/login` with `Cache-Control: private, no-store`
- Bot internal bridge reachability: check `Settings -> MboWazap (Bot)` in the signed-in CRM dashboard.

## 5. Client Delivery & Go-Live Checklist

1. **Supabase Service Role Key**: Set `SUPABASE_SERVICE_ROLE_KEY` in Railway (`MbowazapCRM` service -> Variables). Until set, `/api/mbowazap/events` and `/api/mbowazap/media` intentionally fail safe with HTTP `503` so `mbowazap-bot` keeps events queued on `/app/data` without data loss.
2. **Database RLS Migration**: Run `wacrm/supabase/migrations/047_mbowazap_events_rls.sql` in the Supabase SQL Editor to enforce RLS on `mbowazap_events`.
3. **Optional Scheduled Crons**: If using delayed automations or flow timeout sweeps, set `AUTOMATION_CRON_SECRET` on `MbowazapCRM` and schedule a 5-minute pinger with header `x-cron-secret` against `/api/automations/cron` and `/api/flows/cron`.
4. **Persistent Volume**: Confirm `mbowazap-bot` has its Railway volume mounted at `/app/data` so WhatsApp sessions and the event outbox survive redeploys.
5. **Security Hygiene**: Rotate any temporary deployment tokens shared during setup and push the verified commit to your GitHub `main` branch so future auto-deploys match production.
