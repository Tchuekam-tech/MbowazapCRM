# MboWazap: comprehensive technical audit and repair report

- **Date:** 2 January 2027
- **Branch:** `audit/bug-hunt-repairs` (8 code commits on top of `main` at `7563492`)
- **Scope:** the CRM (`wacrm/`), the WhatsApp gateway (`antisnowflake-bot-main/`), the database migrations, and the deployment documents

## 1. Summary

The audit confirmed and fixed defects in every area of the product. The ones that mattered most:

1. **One customer message could freeze WhatsApp for every business.** A 200-byte fake image with the caption `.removebg` put the shared gateway in an endless loop.
2. **A workspace admin could take over another workspace's WhatsApp number** with one database request, then read its incoming messages and send as it.
3. **Any business that paired its number could act as the owner of the shared gateway** by typing commands on its own phone.
4. **People who had opted out could still be messaged**, and campaigns could message the same person twice.
5. **Features offered on screen never ran:** scheduled automations, "conversation assigned" automations, and menus answered by typing.
6. **Busy accounts stopped seeing new messages** once a conversation passed 1,000 messages.

No feature, demo catalog, demo company, testimonial or landing page section was removed. No file was deleted.

**Verdict:** ready for production once the steps in [section 7](#7-production-blockers) are done. They are deployment steps, not open defects.

## 2. How the system fits together

| Part | What it does |
| --- | --- |
| `wacrm/` | Next.js 16 CRM: inbox, contacts, pipelines, broadcasts, automations, flows, AI replies, Jarvis, Marketing and Video Studio, public API |
| `antisnowflake-bot-main/` | One long-running WhatsApp gateway shared by all businesses, plus the Davila AI assistant |
| Bridge | Signed (HMAC) requests in both directions; each event has an id so that a retry is stored once (`wacrm/docs/mbowazap-bridge.md`) |
| Supabase | Every row belongs to an account. Row-level security protects browser access; background engines use the service role and filter by account themselves |
| Cron | The gateway calls `/api/cron/tick` every 60 seconds. This drives waits, schedules, drips, scheduled broadcasts, Jarvis and website sync |

Two facts explain many of the defects below:

- The gateway is **one process for all tenants**, so anything that blocks it stops everybody.
- The database API returns **at most 1,000 rows** and doesn't say that it left some out.

## 3. Confirmed defects and fixes

Severity reflects impact on a live, multi-tenant service. Test names are relative to `wacrm/src/`, or to `antisnowflake-bot-main/test/` where marked "gw".

### 3.1 Security and tenant isolation

| Severity | Defect and impact | Root cause | Fix | Evidence |
| --- | --- | --- | --- | --- |
| Critical | A crafted "image" captioned `.removebg` or `.remini` froze the gateway for all businesses until restart | `file-type` 16 loops forever on a zero-size header (GHSA-5v7r-6r5c-r473) | Media type read from a fixed prefix (`lib/fileType.js`); dependency removed | Loop reproduced in a time-limited process; gw `runtime-safety.spec.js` |
| Critical | A workspace admin could claim a number another workspace had paired, read its messages and send as it | Members could write `whatsapp_config` directly | Migration 063: only the server writes it, except the "save media" switch | Live cross-tenant requests now refused; `verify-schema.sql` |
| Critical | A paired customer could type `.sudo`, `.update` or `.mode` and act as owner of the shared gateway; people writing to them got the bot's menu | The command router treated every paired phone as the operator's | Commands, group notices and call rejection run only for the operator's number, or one the CRM gave to Davila | gw `tenancy.spec.js` |
| High | A link to a 100 KB page of nested tags blocked the gateway for over 20 seconds; an endless page was read without limit | The preview library parses the whole page, and its timeout ends before the body is read | Own fetch: 1 MB at most, timeout covers the body, only flat title and meta tags are parsed | Measured before the fix; gw `security.spec.js` |
| High | The pairing screen could treat a number linked by someone else as linked by this account | "Live on the gateway" was taken as proof of ownership | Ownership follows this account's own pairing attempt | `api/mbowazap/control-routes.test.ts` |
| High | While a number was only typed into the pairing form, its traffic was accepted; disconnecting could log that number out | The unconfirmed number was already trusted | Traffic is refused until paired; disconnect cancels the attempt | `lib/mbowazap/ingest.test.ts`, `control-routes.test.ts` |
| High | Conversations, deals, notes and tags could point at another workspace's records, and an assignment notification could reveal a foreign contact's name | Policies checked the row's account, not the records it referred to | Migration 063: same-account checks; notifications only reach teammates | Live probe; `verify-schema.sql` |
| High | An agent could switch Jarvis to fully autonomous from the chat | Settings checked for admin, the chat did not | Same admin check in the chat | `lib/jarvis/jarvis-chat.test.ts` |
| Medium | `.fb` fetched any address that contained the text "facebook.com", including ones on the gateway's own network (the response was not shown to the sender) | The text was matched, not the host | The host is checked, at every redirect | gw `commands.spec.js` |
| Medium | `.attp` text could add options to the ffmpeg filter. Reading a server file this way was tried and did not work on ffmpeg 6.1 | Customer text was escaped into the filter | The text is passed in a file | Injection reproduced; gw `commands.spec.js` |
| Medium | Exported contact names could run as spreadsheet formulas | Raw values in the CSV | Formulas are neutralised, accents kept | `lib/csv.test.ts` |

### 3.2 WhatsApp connection and messages

| Severity | Defect and impact | Root cause | Fix | Evidence |
| --- | --- | --- | --- | --- |
| High | A business had to pair again after a crash at the wrong moment | A half-written credentials file was cleaned up, or replaced its own backup | Restored from backup before cleanup; only a complete file replaces the backup | gw `session-restore.spec.js` |
| High | A customer's second opt-out, AI pause, deal, fact or reaction was dropped | Event ids repeated between occurrences | One id per occurrence | gw `bridge/reporter.spec.js` |
| High | A failed unread counter update cost the customer their automation or AI reply | Follow-up work was skipped when that update failed | Follow-up work survives the retry | `lib/mbowazap/ingest.test.ts` |
| Medium | A number moved to another workspace did not import its history | Events were de-duplicated globally | De-duplicated per workspace | `lib/mbowazap/ingest.test.ts` |
| Medium | Anti-spam limits and duplicate checks were shared between businesses | One global memory | Kept per business | gw `tenancy.spec.js` |
| Medium | A Tally lead nobody had talked to could be handled through an unrelated business | Any connected socket was used | Goes to the operator only | gw `tenancy.spec.js` |
| Medium | Repeated connection failures retried too fast; media uploads to the CRM were not retried | Backoff was reset; no retry | Exponential backoff; retries | gw `bridge/wacrmClient.spec.js` |
| Medium | `.attp` drew an empty sticker for any text with an apostrophe | The quote ended the value | Text passed in a file | Rendered image checked |

### 3.3 Consent, campaigns and broadcasts

| Severity | Defect and impact | Root cause | Fix | Evidence |
| --- | --- | --- | --- | --- |
| Critical | Opted-out people could be messaged in accounts with over 1,000 rows, or after a failed read | Segments read one page and ignored errors | Every page is read; an error stops the send | `lib/marketing/marketing-engines.test.ts` |
| High | STOP was ignored unless Davila handled the chat | Only the gateway's assistant understood it | STOP, and the same in the product's languages, tags "Opted out" on both connection types, ends the flow and gets no AI reply | `lib/contacts/opt-out.test.ts`; live run |
| High | "Ne plus m'écrire" was not recognised as an opt-out | The apostrophe was removed from the message but not from the phrase list | Both sides are normalised the same way | gw `security.spec.js` |
| High | A double click on "promote winner" messaged every held-out contact twice | Recipients were not claimed before sending | Each recipient is claimed first; the first promotion decides | `api/marketing/campaigns/route.test.ts`; live: 16 sends, 16 people, 3 simultaneous clicks |
| High | Jarvis campaigns resent messages after a timeout, a crash, or a pause during a send | An unknown outcome was treated as "not sent" | Lease per campaign; an unknown outcome pauses it and is never resent | `lib/jarvis/campaign-engine.test.ts` |
| Medium | Jarvis follow-ups and Tally reminders reached opted-out contacts | No opt-out check | Checked before sending | `lib/jarvis/execute-action.test.ts`; the Tally reminder by code review |
| Medium | On an account linked through MboWazap, a broadcast went through the whole wizard and then failed for everyone | The screen did not know broadcasts need the official API | Notice on the first step with where to go instead; sending is refused before anything is created; drafts still work | Live run |
| Medium | Choosing another template kept the previous one's image and values | The wizard did not reset them | Reset on change | Code review |
| Medium | A/B results hid how many people could not be reached; simultaneous clicks could store a wrong count | Failures were dropped; the count was "old value plus mine" | Failures and the main reason are shown; the count comes from the recipients | `api/marketing/campaigns/route.test.ts` |
| Medium | A failed coupon redemption still used up the coupon | No rollback | Rolled back | `api/marketing/coupons/route.test.ts` |
| Medium | A slow drip batch started work on rows whose reservation had expired | One reservation time for the batch | Reserved per row | `lib/marketing/drip-engine.test.ts` |
| Low | Local numbers from Côte d'Ivoire and Congo lost their leading 0 in Jarvis campaigns | One rule for all countries | Kept for 225 and 242 | `lib/jarvis/campaign-parser.test.ts` |

### 3.4 Automation and AI

| Severity | Defect and impact | Root cause | Fix | Evidence |
| --- | --- | --- | --- | --- |
| High | Scheduled and "conversation assigned" automations never ran | Offered in the builder, never triggered | Schedules run once per slot in the author's time zone; assignment triggers from every place that assigns | `lib/automations/engine.triggers.test.ts`, `schedule.test.ts`; live: one run across 3 simultaneous ticks |
| High | A customer who typed "1" in reply to a menu was asked again forever | Linked numbers send menus as numbered text, but only button taps were understood | Typed numbers and labels pick the option | `lib/whatsapp/inbound/typed-reply.test.ts`, `lib/flows/engine.test.ts` |
| High | Several messages in a row got several overlapping AI answers | Each message started its own reply | The newest message replaces older runs; STOP cancels a reply being written | `lib/ai/auto-reply.test.ts` |
| Medium | Round-robin always picked the same person; `{{ contact.* }}` was sent unfilled; conditions needed technical ids | Incomplete implementation | Least busy member who can answer; variables filled; picked by name | `lib/automations/*.test.ts` |
| Medium | "Une table pour 4 personnes" handed the chat to a human | Parts of words were matched | Whole words and context | gw `security.spec.js` |

### 3.5 Inbox, contacts, pipelines and settings

| Severity | Defect and impact | Root cause | Fix | Evidence |
| --- | --- | --- | --- | --- |
| Critical | After 1,000 messages in a conversation, new ones no longer showed | The oldest 1,000 were loaded | Opens on the latest, with a button for earlier ones | `lib/inbox/realtime.test.ts`; live with 1,200 messages |
| High | Conversations, deals, contacts in the deal form and pipeline totals were cut off at 1,000 | Single-page reads | All pages are read | Same paging helper as segments (`lib/marketing/marketing-engines.test.ts`); these screens by code review |
| High | Saving custom fields could wipe them, or save one contact's values onto another | Delete first, then insert; late answers were accepted | Only changes are saved; late answers are ignored | `lib/contacts/custom-values.test.ts` |
| High | After changing an email address, the password could never be changed again | The form signed in with an outdated copy of the address | The real address is used; migration 064 keeps the copy in step and repairs existing rows | Live browser run |
| Medium | Contacts with a deal linked to a conversation could not be deleted | Foreign key without a delete rule | Migration 063 | `verify-schema.sql` |
| Medium | Search broke on commas and `%`, and missed numbers typed with spaces | Unescaped filter text | Escaped; digits are compared | `lib/supabase/search.test.ts`; live |
| Medium | A failed load of the pipelines page created a second default pipeline; a direct visit created none | "Failed" and "empty" were treated the same | Told apart | Live run (one pipeline after a direct visit and a reload); failed load by code review |
| Medium | The inbox side panel briefly showed the previous customer's tags, deals and half-written note | State carried over | Reset per contact | Code review |
| Medium | The notification badge dropped when anyone's notification was deleted | Delete events go to everybody | The badge counts again | `hooks/unread-realtime-stores.test.ts` |
| Low | Enter sent an unfinished Korean word; Video Studio snapped back to the first video; unsaved Company DNA edits were lost; tag colours had no names | Various | Fixed | `lib/keyboard.test.ts`, `i18n/messages.test.ts` |
| Low | Deleting the "Opted out" tag silently removed every opt-out | No warning | The dialog explains it | Live run |

## 4. Areas examined and found sound

Login, sign-up, session handling, password recovery, route protection, invitations, roles, API keys, bridge signatures and replay protection, Meta webhook signatures, encryption of stored credentials, protection of webhook and knowledge URLs against internal addresses, cron authentication, error pages and security headers. Viewers were refused on all five write actions tried live.

## 5. Tests performed

| Check | Result |
| --- | --- |
| CRM unit and integration tests | **1,557 passed, 0 failed** (1,397 before the audit) |
| CRM typecheck | Passed |
| CRM lint | 0 errors, 73 warnings (all in patterns that existed before) |
| CRM production build | Passed, no warnings |
| MCP server typecheck | Passed |
| Gateway tests | **163 passed, 1 failed** of 164 (see below) |
| Gateway clean install from the new lockfile | Passed |
| All 64 migrations from an empty database, then the schema check | Passed |
| `npm audit`, CRM | 0 vulnerabilities |
| `npm audit`, gateway | High findings remain in old scraping packages (section 6) |
| `npm audit`, MCP server | 1 high finding in `zod` (section 6) |
| Live scenario: production build, real Supabase, simulated gateway | Passed |
| Browser walk: every main screen and tab, 98 page loads, desktop and phone size | No console errors, failed requests or sideways scrolling |

**The one failing gateway test** ("catalog images are valid JPEGs") needs the real images from Git LFS. This checkout only has the placeholders. It failed before the audit too. The CI configuration downloads the images.

**The live scenario covered:** signed and unsigned events, duplicates, automation replies, read receipts, STOP, manual sending, live updates, A/B launch and promotion, simultaneous cron ticks, adding and searching contacts, pipelines, password change and recovery, and viewer permissions.

**Not tested:**

- A real WhatsApp phone: QR code, eight-digit code, media and reconnection were checked in code and with simulated connections only.
- The official WhatsApp Cloud API, AI providers, Buffer and Tally, which need live accounts.
- CI on this branch. It only runs for pull requests and `main`.
- Load with many simultaneous businesses.

## 6. Remaining risks

None of these blocks a release.

| Risk | Consequence | Suggestion |
| --- | --- | --- |
| The gateway is one process for every business, with one send limit (15 a minute) shared by all | A busy business slows the others, and sends can time out in the CRM | Limits per business; later, more than one gateway process |
| Old scraping packages in the gateway (`cheerio`, `ruhend-scraper`, `mumaker`, `link-preview-js`) have known denial-of-service issues | They now only parse pages from fixed sites, or reduced content | Turn off or remove the entertainment commands that need them |
| Public commands upload customer images to third-party hosts (existing behaviour) | Privacy | Confirm this is wanted on business numbers |
| `zod` 3 in the MCP server has a memory advisory | It runs on the user's own computer with their own input | Move to `zod` 4.6.6 or later |
| The Meta webhook answers before the message is stored | A database outage at that moment loses the message | Store first, as the bridge does |
| A crash between storing a message and its follow-up work | That message gets no automation or AI reply | A stored queue |
| Rate limits, circuit breaker and AI cancellation live in memory | With several CRM instances each counts alone | Shared storage before scaling out |
| Viewers can read encrypted credentials through the database API (encrypted, not plain) | Needless exposure | Restrict those columns |
| Agents can change campaign and broadcast status directly in the database | Could restart a campaign in their own workspace | Move to server routes, as done for `whatsapp_config` |
| Updating a contact's tags through the public API can remove "Opted out" | Integrations can undo an opt-out | Protect the tag in the API |
| A name that resolves differently between the check and the request (DNS rebinding) | Narrow way to reach an internal address | Pin the checked address |
| An A/B send runs inside the web request | Large audiences can exceed the time limit; promoting again reaches whoever was left out | Move to the cron worker |
| Deleting a user who owns an account is refused by the database | Needs manual cleanup | Add an account deletion feature |
| Some Marketing, Video and Jarvis texts are English only | Mixed languages on screen | Translate |

**Product decision, left as it is:** the AI auto-reply stays silent for the whole account while any "new message" or "keyword" automation is active. This is deliberate and tested, but may surprise users.

## 7. Production blockers

No open defect blocks production. These steps must be done, in this order:

1. **Merge through a pull request**, so that CI runs, including the Git LFS image test.
2. **Deploy the CRM first, then apply migration 063.** An older CRM cannot save a WhatsApp connection once 063 is in place.
3. **Apply migration 064**, before or after the deploy.
4. **Redeploy the gateway.** The freeze in section 3.1 stays open until then.
5. **Review active automations before deploying.** Those with a schedule or the "conversation assigned" trigger were silent until now and will start running. Schedules saved without a time zone are read as UTC until they are edited.

Also check the settings: `MBOWAZAP_SECRET` and `AUTOMATION_CRON_SECRET` must be the same on both services, and `MBOWAZAP_DAVILA_ACCOUNT_IDS` should contain the operator's own account.

## 8. Recommended next actions

1. Deploy the gateway fix soon: anyone who can message a paired number in public mode can trigger the freeze.
2. Pair a real test phone by QR code and by eight-digit code, restart the gateway, and check that it reconnects and that media arrives.
3. Decide which entertainment commands belong on business numbers, and turn the rest off.
4. Store Meta webhook messages before answering.
5. Add send limits per business on the gateway.
6. Tell customers what changed: STOP now works on every connection, and a Jarvis campaign pauses when WhatsApp doesn't confirm a message. That recipient is marked as failed and is not messaged again.
