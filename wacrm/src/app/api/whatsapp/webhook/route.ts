import { NextResponse, after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { decrypt, encrypt, isLegacyFormat } from '@/lib/whatsapp/encryption'
import { getMediaUrl } from '@/lib/whatsapp/meta-api'
import { mirrorInboundMedia } from '@/lib/whatsapp/mirror-inbound-media'
import {
  hasUsableIdentity,
  resolveInboundIdentity,
  type WaContactPayload,
} from '@/lib/whatsapp/wa-identity'
import { reopenClosedConversation } from '@/lib/conversations/reopen'
import { hasServiceRoleKey } from '@/lib/flows/admin-client'
import { verifyMetaWebhookSignature } from '@/lib/whatsapp/webhook-signature'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import {
  handleTemplateWebhookChange,
  isTemplateWebhookField,
} from '@/lib/whatsapp/template-webhook'
import {
  handleStatusUpdate,
  findOrCreateContact,
  findOrCreateConversation,
  lookupInternalIdByMetaId,
  handleInboundReaction,
  flagBroadcastReplyIfAny,
  dispatchInboundLifecycle,
} from '@/lib/whatsapp/inbound'

// The `after()` callback in POST runs within this route's max duration.
// Inbound processing can fan out to per-media Meta verification calls, so
// give it headroom beyond the platform default (Vercel clamps this to the
// plan's ceiling). Tune as needed.
export const maxDuration = 60

// There is deliberately no anon-key fallback: under RLS the anon key
// reads no rows, so every inbound message was silently dropped after a
// 200. Without the service key we refuse the request instead, and Meta
// keeps retrying until the deployment is fixed.
function serviceUnavailable() {
  console.error('[webhook] SUPABASE_SERVICE_ROLE_KEY is not configured')
  return NextResponse.json({ error: 'service_unavailable' }, { status: 503 })
}

// Lazy-initialized to avoid build-time crash when env vars are missing
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
  }
  return _adminClient
}

interface WhatsAppMessage {
  id: string
  /**
   * Sender's phone number. **Optional since Meta's username rollout** —
   * a sender who has adopted a WhatsApp username and has no recent
   * interaction history with this business arrives with no phone number
   * at all, identified only by `from_user_id` (issue #519). See
   * `@/lib/whatsapp/wa-identity`.
   */
  from?: string
  /** Sender's business-scoped user ID (BSUID). */
  from_user_id?: string
  /** Sender's portfolio-level BSUID. */
  from_parent_user_id?: string
  timestamp: string
  type: string
  text?: { body: string }
  image?: { id: string; mime_type: string; caption?: string }
  video?: { id: string; mime_type: string; caption?: string }
  document?: { id: string; mime_type: string; filename?: string; caption?: string }
  audio?: { id: string; mime_type: string }
  sticker?: { id: string; mime_type: string }
  location?: { latitude: number; longitude: number; name?: string; address?: string }
  reaction?: { message_id: string; emoji: string }
  /**
   * Set when the customer taps a button or list row on an interactive
   * message we sent. `button_reply.id` / `list_reply.id` is whatever id
   * we put on the button/row when sending — the Flows engine uses this
   * to advance the per-contact run.
   */
  interactive?: {
    type: 'button_reply' | 'list_reply'
    button_reply?: { id: string; title: string }
    list_reply?: { id: string; title: string; description?: string }
  }
  /**
   * Set when the customer taps a QUICK_REPLY button on a *template*
   * message — a broadcast, or any template send. Meta uses a different
   * envelope from `interactive` above: `type: 'button'`, the label in
   * `button.text`, and the payload configured on the template's button
   * in `button.payload` (Meta's own template editor doesn't ask for a
   * payload and mirrors the label into it).
   */
  button?: { text?: string; payload?: string }
  /** Present when the customer swipe-replies to one of our messages. */
  context?: { id: string }
}

/** One entry of a failed status's `errors` array, as Meta sends it. */
interface MetaStatusError {
  code: number
  title: string
  message?: string
  error_data?: { details?: string }
  href?: string
}

interface WhatsAppWebhookEntry {
  id: string
  changes: Array<{
    value: {
      messaging_product: string
      metadata: {
        display_phone_number: string
        phone_number_id: string
      }
      contacts?: Array<{
        profile: { name?: string; username?: string }
        /** Absent for a username-only sender — see WhatsAppMessage.from. */
        wa_id?: string
        user_id?: string
        parent_user_id?: string
      }>
      messages?: WhatsAppMessage[]
      statuses?: Array<{
        id: string
        status: string
        timestamp: string
        recipient_id: string
        /**
         * Only present when `status === 'failed'`. Meta's reason for the
         * failure — `code` is a stable numeric error code (e.g. 131049),
         * `title` a short label, `error_data.details` the human-readable
         * explanation. See #535.
         */
        errors?: MetaStatusError[]
      }>
    }
    field: string
  }>
}

// GET - Webhook verification
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const mode = searchParams.get('hub.mode')
    const challenge = searchParams.get('hub.challenge')
    const verifyToken = searchParams.get('hub.verify_token')

    if (mode !== 'subscribe' || !challenge || !verifyToken) {
      return NextResponse.json(
        { error: 'Missing verification parameters' },
        { status: 400 }
      )
    }

    if (!hasServiceRoleKey()) return serviceUnavailable()

    // Fetch all whatsapp configs to check verify tokens
    const { data: configs, error: configError } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('id, verify_token')

    if (configError || !configs) {
      console.error('Error fetching configs for verification:', configError)
      return NextResponse.json(
        { error: 'Verification failed' },
        { status: 403 }
      )
    }

    // Check if any config's verify_token matches. Also collect the
    // matching row so we can opportunistically upgrade its token to
    // GCM if it was still in the legacy CBC format.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let matchedConfig: any = null
    for (const config of configs) {
      if (!config.verify_token) continue
      try {
        if (decrypt(config.verify_token) === verifyToken) {
          matchedConfig = config
          break
        }
      } catch {
        // Malformed / wrong-key token row — skip it and keep checking.
      }
    }

    if (matchedConfig) {
      // Fire-and-forget GCM upgrade. Safe to run on every subscribe
      // since it's a no-op once the column is already GCM.
      if (isLegacyFormat(matchedConfig.verify_token)) {
        void supabaseAdmin()
          .from('whatsapp_config')
          .update({ verify_token: encrypt(verifyToken) })
          .eq('id', matchedConfig.id)
          .then(({ error }: { error: unknown }) => {
            if (error) {
              console.warn(
                '[webhook] verify_token GCM upgrade failed:',
                (error as { message?: string })?.message ?? error,
              )
            }
          })
      }
      // Return challenge as plain text
      return new Response(challenge, {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    }

    return NextResponse.json(
      { error: 'Verification token mismatch' },
      { status: 403 }
    )
  } catch (error) {
    console.error('Error in webhook GET verification:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

// POST - Receive messages
export async function POST(request: Request) {
  // Read raw body first so we can HMAC-verify the exact bytes Meta
  // signed. request.json() would re-encode and break the signature.
  const rawBody = await request.text()
  const signature = request.headers.get('x-hub-signature-256')

  if (!verifyMetaWebhookSignature(rawBody, signature)) {
    // 401 (not 200) — we want Meta's delivery dashboard to show failures
    // loudly if a misconfiguration causes signatures to stop matching,
    // rather than silently eating events.
    console.warn('[webhook] rejected request with invalid signature')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  if (!hasServiceRoleKey()) return serviceUnavailable()

  let body: { entry?: WhatsAppWebhookEntry[] }
  try {
    body = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  // Store inbound messages BEFORE answering: a 200 tells Meta never to send
  // the delivery again, so acking first lost every message that arrived
  // during a database outage. This part is a few small queries per message;
  // a failure answers 503 and Meta retries the delivery. Messages that were
  // already stored are skipped on the retry (issue #367).
  const followUps: FollowUp[] = []
  const stored = await storeInboundMessages(body, followUps)

  // Everything slow (media downloads, flows, automations, AI replies,
  // customer webhooks) runs AFTER the response, so Meta gets its ack within
  // its timeout.
  //
  // This MUST use `after()` rather than a detached promise: on serverless
  // platforms (we run on Vercel) the function can be frozen or terminated
  // the moment the response is sent, so a floating promise's work is not
  // guaranteed to finish (see issue #301). `after()` keeps the function
  // alive until the callback resolves (within the route's maxDuration).
  after(async () => {
    // On a 503 the statuses and template events come back with the retry.
    // Follow-ups can't wait for it: their messages are stored, so the retry
    // will skip them.
    if (stored) await processEvents(body)
    for (const followUp of followUps) {
      try {
        await followUp()
      } catch (error) {
        console.error('[webhook] follow-up failed:', error)
      }
    }
  })

  if (!stored) {
    return NextResponse.json({ error: 'temporarily_unavailable' }, { status: 503 })
  }
  return NextResponse.json({ status: 'received' }, { status: 200 })
}

/** Work for a stored message that may finish after the response. */
type FollowUp = () => Promise<void>

/** The database didn't take the message, but may on Meta's next attempt. */
class RetryableError extends Error {}

/**
 * Store every inbound message in the delivery. Returns false if any of them
 * should be retried. One bad message never stops the others, and one that
 * can never be stored is logged instead of being retried for days.
 */
async function storeInboundMessages(
  body: { entry?: WhatsAppWebhookEntry[] },
  followUps: FollowUp[]
): Promise<boolean> {
  let stored = true
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (isTemplateWebhookField(change.field)) continue
      try {
        if (!(await storeChange(change.value, followUps))) stored = false
      } catch (error) {
        if (error instanceof RetryableError) stored = false
        console.error('[webhook] failed to store change:', change.field, error)
      }
    }
  }
  return stored
}

/** Delivery statuses and template events. Nothing here is retried. */
async function processEvents(body: { entry?: WhatsAppWebhookEntry[] }) {
  // Meta batches events. One event that throws must not take the rest of
  // the batch with it — each is isolated and logged.
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      try {
        await processChange(entry.id, change)
      } catch (error) {
        console.error('[webhook] failed to process change:', change.field, error)
      }
    }
  }
}

async function processChange(
  wabaId: string,
  change: WhatsAppWebhookEntry['changes'][number]
) {
  // Template-lifecycle events (status / quality / components
  // updates from Meta) come in on a different change.field and
  // have a different value shape — route them through the
  // dedicated handler. Skip the messaging branches below so we
  // don't try to read message-shaped fields off a template event.
  // `entry.id` is the WABA id for template events — the handler
  // needs it to resolve the owning account when the template has
  // no local row yet (#534).
  if (isTemplateWebhookField(change.field)) {
    await handleTemplateWebhookChange(
      {
        field: change.field,
        value: change.value as unknown,
        wabaId,
      },
      supabaseAdmin(),
    )
    return
  }

  for (const status of change.value?.statuses ?? []) {
    try {
      await handleStatusUpdate(supabaseAdmin(), status)
    } catch (error) {
      console.error('[webhook] failed to apply status:', status.id, error)
    }
  }
}

/** Store one change's messages. Returns false if any should be retried. */
async function storeChange(
  value: WhatsAppWebhookEntry['changes'][number]['value'] | undefined,
  followUps: FollowUp[]
): Promise<boolean> {
  if (!value?.messages || !value.contacts) return true

  const phoneNumberId = value.metadata.phone_number_id

  // Find user's config by phone_number_id. `.single()` returns
  // PGRST116 for both 0 rows AND ≥2 rows — distinguish them so
  // operators see the real cause in logs. ≥2 rows shouldn't happen
  // post-migration 013 (UNIQUE constraint), but a row created
  // before the constraint, or a race, would still surface here.
  const { data: configRows, error: configError } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('*')
    .eq('phone_number_id', phoneNumberId)

  if (configError) {
    console.error(
      'Error fetching whatsapp_config for phone_number_id:',
      phoneNumberId,
      configError
    )
    return false
  }

  if (!configRows || configRows.length === 0) {
    console.error('No config found for phone_number_id:', phoneNumberId)
    return true
  }

  if (configRows.length > 1) {
    console.error(
      `Multiple configs (${configRows.length}) found for phone_number_id:`,
      phoneNumberId,
      '— inbound message dropped. Resolve duplicates so each number maps to a single account.',
      'Account owners:',
      configRows.map((r: { account_id: string; user_id: string }) => `${r.account_id} (admin ${r.user_id})`)
    )
    return true
  }

  const config = configRows[0]

  let stored = true

  for (const message of value.messages) {
    try {
      await storeMessage(
        message,
        contactForMessage(message, value.contacts),
        // Tenancy — drives every contact / conversation lookup
        // and the engines' active-row dispatch.
        config.account_id,
        // Audit / sender-of-record — used as the user_id on row
        // inserts that need it for NOT NULL FK compliance. Always
        // the admin who saved the WhatsApp config.
        config.user_id,
        config.access_token,
        // Default ON: the column is NOT NULL DEFAULT TRUE, but a row
        // read before migration 039 lands would have it undefined,
        // and losing attachments is the failure mode worth avoiding.
        config.mirror_inbound_media !== false,
        followUps
      )
    } catch (error) {
      if (error instanceof RetryableError) stored = false
      console.error('[webhook] failed to store message:', message.id, error)
    }
  }
  return stored
}

/**
 * The `contacts[]` entry describing a message's sender. The array lists
 * senders, not messages (two messages from one person share an entry),
 * so it can't be indexed alongside `messages[]` — that could hand one
 * customer another's name and business-scoped user id.
 */
function contactForMessage(
  message: WhatsAppMessage,
  contacts: WaContactPayload[]
): WaContactPayload | undefined {
  const sender = contacts.find(
    (c) =>
      (!!message.from && c.wa_id === message.from) ||
      (!!message.from_user_id && c.user_id === message.from_user_id)
  )
  return sender ?? (contacts.length === 1 ? contacts[0] : undefined)
}

async function storeMessage(
  message: WhatsAppMessage,
  contact: WaContactPayload | undefined,
  // Tenancy. Resolved from the matched whatsapp_config row; every
  // contact / conversation / message row created downstream is
  // stamped with this so any member of the account can see it.
  accountId: string,
  // Sender-of-record for inserts that need a NOT NULL user_id FK
  // (contacts, conversations). Always the admin who saved the
  // WhatsApp config; the choice is arbitrary post-017 but stable.
  configOwnerUserId: string,
  encryptedAccessToken: string,
  // Per-account opt-out for the inbound-media mirror (migration 039).
  mirrorMedia: boolean,
  followUps: FollowUp[]
) {
  // Phone number OR business-scoped user ID — Meta sends only the
  // latter for a sender who has adopted a WhatsApp username (#519).
  const identity = resolveInboundIdentity(message, contact)
  if (!hasUsableIdentity(identity)) {
    // Neither key present. Creating a row anyway would mean an
    // unreachable contact that can never be matched again, so drop the
    // delivery loudly instead of silently accumulating them.
    console.error(
      '[webhook] inbound message carries neither a phone number nor a BSUID; skipping:',
      message.id
    )
    return
  }

  // Find or create contact
  const contactOutcome = await findOrCreateContact(
    supabaseAdmin(),
    accountId,
    configOwnerUserId,
    identity
  )
  if (!contactOutcome) throw new RetryableError('contact lookup/create failed')
  const contactRecord = contactOutcome.contact

  // Find or create conversation
  const convResult = await findOrCreateConversation(
    supabaseAdmin(),
    accountId,
    configOwnerUserId,
    contactRecord.id
  )
  if (!convResult) throw new RetryableError('conversation lookup/create failed')
  const conversation = convResult.conversation

  // Emit conversation.created as soon as the thread is opened — BEFORE
  // the reaction short-circuit below — so a conversation first opened by
  // a reaction still fires the event, and a subscriber always sees the
  // thread open before its first message.received.
  if (convResult.created) {
    followUps.push(() =>
      dispatchWebhookEvent(supabaseAdmin(), accountId, 'conversation.created', {
        conversation_id: conversation.id,
        contact_id: contactRecord.id,
      })
    )
  }

  // Reactions short-circuit here — they aren't messages. We never insert
  // into `messages`, never bump unread_count, never update last_message_text.
  if (message.type === 'reaction') {
    followUps.push(() =>
      handleInboundReaction(supabaseAdmin(), {
        targetMessageId: message.reaction?.message_id ?? '',
        conversationId: conversation.id,
        contactId: contactRecord.id,
        emoji: message.reaction?.emoji,
      })
    )
    return
  }

  // Parse message content based on type
  const { contentText, media, interactiveReplyId } = parseMessageContent(message)

  // Resolve swipe-reply context if present. A missing parent is fine —
  // we just store NULL and the UI renders the message without a quote.
  let replyToInternalId: string | null = null
  if (message.context?.id) {
    replyToInternalId = await lookupInternalIdByMetaId(
      supabaseAdmin(),
      message.context.id,
      conversation.id
    )
    if (!replyToInternalId) {
      console.warn(
        '[webhook] reply context parent not found:',
        message.context.id
      )
    }
  }

  // Insert message — field names MUST match the messages table schema
  // (see supabase/migrations/001_initial_schema.sql):
  //   conversation_id, sender_type, content_type, content_text,
  //   media_url, media_type, template_name, message_id, status,
  //   created_at

  // The messages.content_type CHECK constraint (widened in migration 010
  // to add 'interactive' for button/list taps) allows:
  //   text, image, document, audio, video, location, template, interactive
  // Map incoming WhatsApp types that aren't in that list to the closest
  // allowed value so the INSERT doesn't fail with a constraint error.
  const ALLOWED_CONTENT_TYPES = new Set([
    'text', 'image', 'document', 'audio', 'video',
    'location', 'template', 'interactive',
  ])
  const contentType = ALLOWED_CONTENT_TYPES.has(message.type)
    ? message.type
    : message.type === 'sticker'
      ? 'image'         // stickers are images
      : message.type === 'button'
        ? 'interactive' // template quick-reply tap (issue #478)
        : 'text'        // reaction, unknown → text fallback

  // Determine whether this is the contact's very first inbound message
  // BEFORE we insert, so the count is accurate. Covers the case where
  // the contact row already exists (manual add / CSV import) but they've
  // never messaged us before — which new_contact_created wouldn't catch.
  const { count: priorCustomerMsgCount, error: countError } = await supabaseAdmin()
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversation.id)
    .eq('sender_type', 'customer')
  if (countError) {
    throw new RetryableError(`message count failed: ${countError.message}`)
  }
  const isFirstInboundMessage = (priorCustomerMsgCount ?? 0) === 0

  // Idempotent insert. Meta retries webhook deliveries (a slow ack, a
  // transient 5xx), and each retry replays the exact same message.id. The
  // unique index on (conversation_id, message_id) added in migration 037
  // makes a replay conflict; `ignoreDuplicates` turns that into an ON
  // CONFLICT DO NOTHING, and the `.select()` then returns the inserted row
  // ONLY on a genuine first insert — an empty result means this delivery
  // was a replay. This is the single idempotency boundary that must sit
  // BEFORE the unread bump and all downstream fan-out below (issue #367).
  const { data: insertedRows, error: msgError } = await supabaseAdmin()
    .from('messages')
    .upsert(
      {
        conversation_id: conversation.id,
        sender_type: 'customer',
        content_type: contentType,
        content_text: contentText,
        // Served from Meta through our proxy until the follow-up below has
        // copied the file into our own storage.
        media_url: media ? `/api/whatsapp/media/${media.id}` : null,
        // Meta's MIME type for the attachment (migration 039). Was
        // discarded before, which forced the download path to guess an
        // extension from the fetched blob — impossible to do until the
        // bytes had already been fetched successfully.
        media_type: media?.mimeType ?? null,
        message_id: message.id,
        status: 'delivered',
        created_at: new Date(parseInt(message.timestamp) * 1000).toISOString(),
        reply_to_message_id: replyToInternalId,
        // Only populated for content_type='interactive'. Migration 010 added
        // the column; null for every other content_type so existing inserts
        // behave identically.
        interactive_reply_id: interactiveReplyId,
      },
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }
    )
    .select('id')

  if (msgError) {
    // Class 22 (bad data) and 23 (constraint) fail the same way every time.
    if (/^2[23]/.test(msgError.code ?? '')) {
      console.error('Error inserting message:', msgError)
      return
    }
    throw new RetryableError(`message insert failed: ${msgError.message}`)
  }

  // Replayed delivery: the message already exists, so acknowledge it as a
  // no-op. Returning here is what keeps a retry from double-bumping unread,
  // re-advancing flows, re-firing automations, re-invoking AI handling, and
  // re-dispatching public webhooks (issue #367).
  if (!insertedRows || insertedRows.length === 0) {
    console.info(
      '[webhook] duplicate inbound message ignored (idempotent replay):',
      message.id
    )
    return
  }

  // Update conversation. The unread bump is done DB-side (migration 037's
  // bump_conversation_on_inbound) rather than as a read-modify-write of the
  // snapshot loaded above: two inbound messages for the same conversation
  // can process concurrently, and computing `snapshot + 1` in the app let
  // both reads see the same value and write the same increment, losing one
  // (issue #369). The RPC increments in a single UPDATE and refreshes the
  // last-message summary in the same statement.
  const { error: convError } = await supabaseAdmin().rpc(
    'bump_conversation_on_inbound',
    {
      p_conversation_id: conversation.id,
      p_last_message_text: contentText || `[${message.type}]`,
    }
  )

  if (convError) {
    console.error('Error updating conversation:', convError)
  }

  followUps.push(async () => {
    if (media && mirrorMedia) {
      await mirrorStoredMedia({
        messageRowId: insertedRows[0].id,
        accountId,
        media,
        encryptedAccessToken,
        messageTimestamp: message.timestamp,
      })
    }

    // A customer writing again re-opens the thread (issue #409). Kept as a
    // separate conditional statement rather than a `status` field on the
    // update above so the write can be gated on the row's CURRENT status in
    // SQL — see the helper for why that matters.
    await reopenClosedConversation(supabaseAdmin(), conversation)

    // If this contact was a recent broadcast recipient, flag the reply
    // so the broadcast's `replied_count` advances (via the aggregate
    // trigger installed in migration 003).
    await flagBroadcastReplyIfAny(supabaseAdmin(), accountId, contactRecord.id)

    // Fan out to flows, automations, AI auto-reply, and public webhooks.
    await dispatchInboundLifecycle(supabaseAdmin(), {
      accountId,
      configOwnerUserId,
      contactId: contactRecord.id,
      conversationId: conversation.id,
      messageId: message.id,
      contentType,
      contentText,
      interactiveReplyId,
      isFirstInboundMessage,
      wasContactCreated: contactOutcome.wasCreated,
    })
  })
}

/**
 * Copy a stored message's attachment into the `chat-media` bucket and point
 * the message at the copy (issue #466). Meta deletes media ~30 days after
 * receipt, so the proxy URL the message was stored with expires.
 *
 * Strictly best-effort: on any failure the message keeps the proxy URL.
 */
async function mirrorStoredMedia(params: {
  messageRowId: string
  accountId: string
  media: InboundMedia
  encryptedAccessToken: string
  messageTimestamp: string
}): Promise<void> {
  const { messageRowId, accountId, media, messageTimestamp } = params
  try {
    const accessToken = decrypt(params.encryptedAccessToken)
    const info = await getMediaUrl({ mediaId: media.id, accessToken })
    const mirrored = await mirrorInboundMedia({
      storage: supabaseAdmin().storage,
      accountId,
      mediaId: media.id,
      downloadUrl: info.url,
      accessToken,
      mimeType: info.mimeType,
      fileSize: info.fileSize,
      fileName: media.fileName,
      messageTimestamp,
    })
    if (!mirrored) return
    const { error } = await supabaseAdmin()
      .from('messages')
      .update({ media_url: mirrored })
      .eq('id', messageRowId)
    if (error) throw new Error(error.message)
  } catch (error) {
    console.error(
      `[webhook] could not copy media ${media.id}:`,
      error instanceof Error ? error.message : error
    )
  }
}

interface InboundMedia {
  id: string
  mimeType: string
  /** The sender's own filename, so a saved copy is called `invoice.pdf`. */
  fileName?: string
}

function parseMessageContent(message: WhatsAppMessage): {
  contentText: string | null
  media: InboundMedia | null
  /**
   * For interactive button / list replies: the stable id of the tapped
   * option (whatever we put on the button when sending). Used by the
   * Flows engine to advance the per-contact run; persisted to
   * `messages.interactive_reply_id` so the inbox bubble can render the
   * tap with the right affordance. Null for everything else.
   */
  interactiveReplyId: string | null
} {
  // Default shape — each case overrides only the fields it cares about.
  const empty = { contentText: null, media: null, interactiveReplyId: null }

  switch (message.type) {
    case 'text':
      return { ...empty, contentText: message.text?.body || null }

    case 'image':
      if (message.image?.id) {
        return {
          ...empty,
          contentText: message.image.caption || null,
          media: { id: message.image.id, mimeType: message.image.mime_type },
        }
      }
      return empty

    case 'video':
      if (message.video?.id) {
        return {
          ...empty,
          contentText: message.video.caption || null,
          media: { id: message.video.id, mimeType: message.video.mime_type },
        }
      }
      return empty

    case 'document':
      if (message.document?.id) {
        return {
          ...empty,
          contentText:
            message.document.caption || message.document.filename || null,
          media: {
            id: message.document.id,
            mimeType: message.document.mime_type,
            fileName: message.document.filename,
          },
        }
      }
      return empty

    case 'audio':
      if (message.audio?.id) {
        return {
          ...empty,
          media: { id: message.audio.id, mimeType: message.audio.mime_type },
        }
      }
      return empty

    case 'sticker':
      // Stickers are images under the hood. Treat them as such so the
      // MessageBubble renders the <img>. The caller maps the DB
      // content_type to 'image' for the CHECK constraint.
      if (message.sticker?.id) {
        return {
          ...empty,
          media: { id: message.sticker.id, mimeType: message.sticker.mime_type },
        }
      }
      return empty

    case 'location':
      if (message.location) {
        const loc = message.location
        const locationText = [loc.name, loc.address, `${loc.latitude},${loc.longitude}`]
          .filter(Boolean)
          .join(' - ')
        return { ...empty, contentText: locationText }
      }
      return empty

    case 'reaction':
      return { ...empty, contentText: message.reaction?.emoji || null }

    case 'interactive': {
      // The customer tapped a reply button or a list row on a message
      // we previously sent. Meta delivers `interactive.button_reply` for
      // 3-button messages and `interactive.list_reply` for list messages.
      // Use the human-readable title as contentText so the inbox bubble
      // renders the tap legibly ("Existing customer"), and stash the
      // stable id separately so the Flows engine can route on it.
      const reply =
        message.interactive?.button_reply ?? message.interactive?.list_reply
      if (reply?.id) {
        return {
          ...empty,
          contentText: reply.title || reply.id,
          interactiveReplyId: reply.id,
        }
      }
      return { ...empty, contentText: '[Interactive reply]' }
    }

    case 'button': {
      // Quick-reply tap on a TEMPLATE message. Meta delivers these under
      // their own `button` envelope rather than `interactive` above, so
      // without this case they fell through to `default` and landed in
      // the inbox as "[Unsupported message type: button]" with a null
      // interactiveReplyId — which also meant the Flows engine and the
      // `interactive_reply` automation trigger never saw the tap, so
      // nothing chained off a broadcast reply (issue #478).
      //
      // `payload` is the stable value (the analogue of
      // `button_reply.id`); `text` is the visible label. Prefer the
      // payload for routing and the label for display, each falling
      // back to the other since a template may carry only one.
      const payload = message.button?.payload || null
      const label = message.button?.text || null
      return {
        ...empty,
        contentText: label || payload,
        interactiveReplyId: payload || label,
      }
    }

    default:
      return {
        ...empty,
        contentText: `[Unsupported message type: ${message.type}]`,
      }
  }
}

