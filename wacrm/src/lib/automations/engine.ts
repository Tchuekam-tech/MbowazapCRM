import type {
  Automation,
  AutomationLogStepResult,
  AutomationStep,
  AutomationTriggerType,
  ConditionStepConfig,
  KeywordMatchTriggerConfig,
  InteractiveReplyTriggerConfig,
  TagTriggerConfig,
  TimeBasedTriggerConfig,
  SendMessageStepConfig,
  SendButtonsStepConfig,
  SendListStepConfig,
  SendTemplateStepConfig,
  SendWebhookStepConfig,
  TagStepConfig,
  UpdateContactFieldStepConfig,
  WaitStepConfig,
  CreateDealStepConfig,
  AssignConversationStepConfig,
} from '@/types'
import { supabaseAdmin } from './admin-client'
import { addContactTagIfAbsent } from '@/lib/contacts/tag-write'
import { MAX_TAG_CHAIN_DEPTH, getTagChainDepth } from '@/lib/contacts/tag-chain'
import { engineSendText, engineSendTemplate, engineSendInteractive } from './meta-send'
import { validateInteractivePayload } from '@/lib/whatsapp/interactive'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import { isAutomationBlockedError } from '@/lib/ai/reply-control'
import { isOptOutTagName } from '@/lib/contacts/opt-out'
import { isTimeZone, latestDueSlot, wallClock } from './schedule'

// ------------------------------------------------------------
// Public API
// ------------------------------------------------------------

export interface AutomationContext {
  /** Raw message text, for keyword_match + message_content conditions. */
  message_text?: string
  /** Conversation the event belongs to, if any. */
  conversation_id?: string
  /** Arbitrary variables accumulated during execution. */
  vars?: Record<string, unknown>
  /** The tag id that was added, for tag_added trigger. */
  tag_id?: string
  /** Agent the conversation was assigned to, for conversation_assigned. */
  agent_id?: string
  /** Button / list-row id the customer picked, for interactive_reply. */
  interactive_reply_id?: string
  /** Whether outbound messages should be suppressed (e.g. Davila is active). */
  suppressReplies?: boolean
  /** Engine bookkeeping, stored with a parked run — see Continuation. */
  resume_after?: Continuation[]
}

/**
 * Where a run carries on once the current scope finishes: the steps after
 * a condition whose branch had to wait.
 */
interface Continuation {
  parent_step_id: string | null
  branch: 'yes' | 'no' | null
  position: number
}

type Outcome =
  | { status: 'done' }
  | { status: 'waiting' }
  | { status: 'failed'; error: string }

export interface DispatchInput {
  /** Account-level tenancy key. Drives the lookup of which active
   *  automations to fire — `automations.account_id` is the tenant
   *  isolation after migration 017. Replaces the previous `userId`
   *  field; the per-automation user_id is read off each row when
   *  needed (sender identity for outbound messages, log audit). */
  accountId: string
  triggerType: AutomationTriggerType
  contactId?: string | null
  context?: AutomationContext
}

/**
 * Fire all active automations matching the given trigger for an
 * account.
 *
 * Must never throw — callers use fire-and-forget from the webhook.
 * All errors are caught and logged; per-automation failures are
 * recorded into automation_logs with status='failed'.
 *
 * Resolves to how many automations the trigger matched.
 */
export async function runAutomationsForTrigger(input: DispatchInput): Promise<number> {
  let matched = 0
  try {
    const db = supabaseAdmin()

    // Tenant isolation. `contactId` can be caller-supplied (the manual
    // POST /api/automations/engine entrypoint reads it straight from the
    // request body), and every step below runs through the service-role
    // client, which bypasses RLS. So before any step can touch the
    // contact, verify it actually belongs to this account. A foreign or
    // forged id is refused silently — callers are fire-and-forget, and a
    // distinct error would leak whether a given contact UUID exists.
    if (input.contactId) {
      const { data: owned, error: ownErr } = await db
        .from('contacts')
        .select('id')
        .eq('id', input.contactId)
        .eq('account_id', input.accountId)
        .maybeSingle()
      if (ownErr) {
        console.error('[automations] contact ownership check failed:', ownErr)
        return 0
      }
      if (!owned) {
        console.warn('[automations] contact not in account, refusing dispatch', input.contactId)
        return 0
      }
    }

    // Also validate any caller-supplied context.conversation_id against this
    // account (and contact) so POST /api/automations/engine cannot inject
    // bot messages into another tenant's conversation.
    if (input.context?.conversation_id) {
      let convQuery = db
        .from('conversations')
        .select('id')
        .eq('id', input.context.conversation_id)
        .eq('account_id', input.accountId)
      if (input.contactId) {
        convQuery = convQuery.eq('contact_id', input.contactId)
      }
      const { data: ownedConv, error: convErr } = await convQuery.maybeSingle()
      if (convErr || !ownedConv) {
        console.warn(
          '[automations] conversation not in account/contact, refusing dispatch',
          input.context.conversation_id,
        )
        return 0
      }
    }

    const { data: automations, error } = await db
      .from('automations')
      .select('*')
      .eq('account_id', input.accountId)
      .eq('trigger_type', input.triggerType)
      .eq('is_active', true)

    if (error) {
      console.error('[automations] fetch failed:', error)
      return 0
    }
    if (!automations || automations.length === 0) return 0

    for (const automation of automations as Automation[]) {
      if (!triggerMatches(automation, input.context)) continue
      matched += 1
      try {
        await executeAutomation(automation, input)
      } catch (err) {
        console.error('[automations] execute failed:', automation.id, err)
      }
    }
  } catch (err) {
    console.error('[automations] dispatch failed:', err)
  }
  return matched
}

/**
 * Tell automations a conversation was given to someone. Call it only when
 * the assignee changed. Two automations assigning back and forth stop at
 * the same depth as chained tags.
 */
export async function dispatchConversationAssigned(input: {
  accountId: string
  contactId: string | null
  conversationId: string
  agentId: string
  context?: AutomationContext
}): Promise<void> {
  const depth = getTagChainDepth(input.context)
  if (depth >= MAX_TAG_CHAIN_DEPTH) {
    console.warn('[automations] conversation_assigned chain depth limit reached', {
      accountId: input.accountId,
      conversationId: input.conversationId,
    })
    return
  }
  await runAutomationsForTrigger({
    accountId: input.accountId,
    triggerType: 'conversation_assigned',
    contactId: input.contactId,
    context: {
      ...input.context,
      conversation_id: input.conversationId,
      agent_id: input.agentId,
      vars: { ...(input.context?.vars ?? {}), _tag_chain_depth: depth + 1 },
    },
  })
}

/**
 * Run the `time_based` automations whose schedule came round since the
 * last tick. There is no customer behind a clock, so these runs have no
 * contact. Each slot is claimed on the row first: overlapping ticks run it
 * once.
 */
export async function runDueScheduledAutomations(now = new Date()): Promise<number> {
  const db = supabaseAdmin()
  const { data, error } = await db
    .from('automations')
    .select('*')
    .eq('trigger_type', 'time_based')
    .eq('is_active', true)
  if (error) throw new Error(`scheduled automations scan failed: ${error.message}`)

  let ran = 0
  for (const automation of (data ?? []) as Automation[]) {
    const cfg = (automation.trigger_config ?? {}) as Partial<TimeBasedTriggerConfig>
    const slot = latestDueSlot(cfg.schedule, cfg.timezone, now)
    // Created or edited after the slot: the first run is the next one.
    if (!slot || Date.parse(automation.updated_at) > slot.getTime() + 59_999) continue
    const { data: claimed, error: claimError } = await db
      .from('automations')
      .update({ last_executed_at: now.toISOString() })
      .eq('id', automation.id)
      .eq('is_active', true)
      .or(`last_executed_at.is.null,last_executed_at.lt.${slot.toISOString()}`)
      .select('id')
    if (claimError) {
      console.error('[automations] could not claim a scheduled run:', automation.id, claimError)
      continue
    }
    if (!claimed || claimed.length === 0) continue
    try {
      await executeAutomation(automation, {
        accountId: automation.account_id,
        triggerType: 'time_based',
      })
      ran += 1
    } catch (err) {
      console.error('[automations] scheduled run failed:', automation.id, err)
    }
  }
  return ran
}

/**
 * Resume a run that was parked at a wait step. Called from the cron
 * endpoint after it grabs a due `automation_pending_executions` row.
 */
export async function resumePendingExecution(pending: {
  id: string
  automation_id: string
  /** Audit-only; the automation row carries account_id for tenancy. */
  user_id: string
  /** Account-scoped lookups read from the automation row, so this
   *  field is just here to mirror the row shape and keep the cron's
   *  pass-through self-documenting. */
  account_id: string
  contact_id: string | null
  log_id: string | null
  parent_step_id: string | null
  branch: 'yes' | 'no' | null
  next_step_position: number
  context: AutomationContext
}): Promise<void> {
  const db = supabaseAdmin()
  const { data: automation, error } = await db
    .from('automations')
    .select('*')
    .eq('id', pending.automation_id)
    .single()

  if (error || !automation) {
    console.error('[automations] resume: missing automation', pending.automation_id, error)
    await markPending(pending.id, 'failed')
    return
  }

  // Turning an automation off has to stop what is already queued too.
  // A wait inside a branch whose condition has since been deleted has
  // nothing to return to — and with parent_step_id nulled by the foreign
  // key, running it would execute the top-level steps instead.
  const abandoned = !(automation as Automation).is_active
    ? 'Stopped: the automation was turned off during this wait'
    : pending.branch !== null && pending.parent_step_id === null
      ? 'Stopped: the step this wait belonged to was removed'
      : null
  if (abandoned) {
    await finalizeLog(pending.log_id, 'partial', abandoned)
    await markPending(pending.id, 'failed')
    return
  }

  const { resume_after: then = [], ...context } = pending.context ?? {}

  try {
    await runPass({
      automation: automation as Automation,
      contactId: pending.contact_id,
      context,
      parentStepId: pending.parent_step_id,
      branch: pending.branch,
      startPosition: pending.next_step_position,
      logId: pending.log_id,
      triggerEvent: 'resumed_wait',
      then,
      results: [],
    })
    await markPending(pending.id, 'done')
  } catch (err) {
    console.error('[automations] resume failed:', err)
    await markPending(pending.id, 'failed')
  }
}

// ------------------------------------------------------------
// Internal execution
// ------------------------------------------------------------

async function executeAutomation(automation: Automation, input: DispatchInput) {
  const db = supabaseAdmin()

  const { data: log, error: logErr } = await db
    .from('automation_logs')
    .insert({
      automation_id: automation.id,
      // Tenancy: matches automation.account_id (NOT NULL post-017).
      account_id: automation.account_id,
      // Audit: keeps the historical "author of this automation"
      // pointer so logs still attribute to the right user even
      // after teammates join the account.
      user_id: automation.user_id,
      contact_id: input.contactId ?? null,
      trigger_event: input.triggerType,
      steps_executed: [],
      // Seeded pessimistically. The row is written BEFORE any step runs,
      // and every terminal path below overwrites it (`appendResults` at
      // the outermost scope, or `finalizeLog`). Seeding 'success' meant a
      // run that died mid-flight — the process frozen, the pod recycled —
      // left a permanent `status: 'success'` with `steps_executed: []`,
      // indistinguishable from an automation that genuinely had nothing
      // to do. 'failed' inverts that: the status only becomes success if
      // execution actually reached the end. See issue #409.
      status: 'failed',
    })
    .select()
    .single()

  if (logErr || !log) {
    console.error('[automations] cannot create log:', logErr)
    return
  }

  // Never take bookkeeping from the caller: the manual trigger endpoint
  // passes its request body straight through as context.
  const context = { ...(input.context ?? {}) }
  delete context.resume_after

  await runPass({
    automation,
    contactId: input.contactId ?? null,
    context,
    parentStepId: null,
    branch: null,
    startPosition: 0,
    logId: log.id,
    triggerEvent: input.triggerType,
    then: [],
    results: [],
  })

  // Atomic counter update via the SQL function from migration 007.
  // Doing this with a client-side read-modify-write raced when the
  // same automation fired for two contacts simultaneously — both
  // would read N and both write N+1, losing one count permanently.
  const { error: rpcErr } = await db.rpc('increment_automation_execution_count', {
    p_automation_id: automation.id,
  })
  if (rpcErr) {
    console.error('[automations] increment counter failed:', rpcErr)
  }
}

interface ExecuteArgs {
  automation: Automation
  contactId: string | null
  context: AutomationContext
  parentStepId: string | null
  branch: 'yes' | 'no' | null
  startPosition: number
  logId: string | null
  triggerEvent: string
  /** Scopes still to run after this one, innermost first. */
  then: Continuation[]
  /** Step results of this pass, written to the log once at the end. */
  results: AutomationLogStepResult[]
  /** What `{{ contact.* }}` reads; loaded only for steps that mention it. */
  contact?: Record<string, unknown>
}

/** Run a scope, then whatever was waiting on it, and record the pass. */
async function runPass(args: ExecuteArgs): Promise<void> {
  let outcome = await executeStepsFrom(args)
  let rest = args.then
  while (outcome.status === 'done' && rest.length > 0) {
    const [next, ...after] = rest
    rest = after
    outcome = await executeStepsFrom({
      ...args,
      parentStepId: next.parent_step_id,
      branch: next.branch,
      startPosition: next.position,
      then: after,
    })
  }

  await appendResults(
    args.logId,
    args.results,
    outcome.status === 'done'
      ? 'success'
      : outcome.status === 'waiting'
        ? 'partial'
        : 'failed',
    outcome.status === 'failed' ? outcome.error : null,
  )
}

async function executeStepsFrom(args: ExecuteArgs): Promise<Outcome> {
  const db = supabaseAdmin()

  const baseQuery = db
    .from('automation_steps')
    .select('*')
    .eq('automation_id', args.automation.id)
    .gte('position', args.startPosition)
    .order('position', { ascending: true })

  const scoped =
    args.parentStepId === null
      ? baseQuery.is('parent_step_id', null)
      : baseQuery.eq('parent_step_id', args.parentStepId).eq('branch', args.branch ?? 'yes')

  const { data: steps, error: stepsErr } = await scoped

  if (stepsErr) return { status: 'failed', error: stepsErr.message }

  const { results } = args

  for (const step of (steps ?? []) as AutomationStep[]) {
    // `wait` is the suspension point: enqueue and stop processing this
    // scope. The cron endpoint will pick it up later.
    if (step.step_type === 'wait') {
      const cfg = step.step_config as WaitStepConfig
      const ms = waitMs(cfg)
      const { error: waitErr } = await db.from('automation_pending_executions').insert({
        automation_id: args.automation.id,
        // Tenancy: account_id required NOT NULL post-017.
        account_id: args.automation.account_id,
        user_id: args.automation.user_id,
        contact_id: args.contactId,
        log_id: args.logId,
        parent_step_id: args.parentStepId,
        branch: args.branch,
        next_step_position: step.position + 1,
        context: args.then.length
          ? { ...args.context, resume_after: args.then }
          : args.context,
        run_at: new Date(Date.now() + ms).toISOString(),
        status: 'pending',
      })
      if (waitErr) {
        const error = `could not schedule the wait: ${waitErr.message}`
        results.push({ step_id: step.id, step_type: step.step_type, status: 'failed', detail: error })
        return { status: 'failed', error }
      }
      results.push({
        step_id: step.id,
        step_type: step.step_type,
        status: 'success',
        detail: `waiting ${cfg.amount} ${cfg.unit}`,
      })
      return { status: 'waiting' }
    }

    try {
      if (step.step_type === 'condition') {
        const cfg = step.step_config as ConditionStepConfig
        const taken = await evaluateCondition(cfg, args)
        results.push({
          step_id: step.id,
          step_type: 'condition',
          status: 'success',
          detail: `branch=${taken ? 'yes' : 'no'}`,
        })
        // Recurse into the chosen branch at position 0 (children use their
        // own ordering within the branch scope). If the branch waits or
        // fails, the steps after this condition must not run now.
        const outcome = await executeStepsFrom({
          ...args,
          parentStepId: step.id,
          branch: taken ? 'yes' : 'no',
          startPosition: 0,
          then: [
            {
              parent_step_id: args.parentStepId,
              branch: args.branch,
              position: step.position + 1,
            },
            ...args.then,
          ],
        })
        if (outcome.status !== 'done') return outcome
        continue
      }

      const detail = await runStep(step, await withContactFields(step, args))
      results.push({
        step_id: step.id,
        step_type: step.step_type,
        status: 'success',
        detail,
      })
    } catch (err) {
      // A human has the conversation (reply engine control): the send is
      // suppressed by design, like an opted-out contact — not a failure.
      // Later steps still run; any further send is gated the same way.
      if (isAutomationBlockedError(err)) {
        results.push({
          step_id: step.id,
          step_type: step.step_type,
          status: 'skipped',
          detail: `skipped: ${err.message}`,
        })
        continue
      }
      const msg = err instanceof Error ? err.message : String(err)
      results.push({
        step_id: step.id,
        step_type: step.step_type,
        status: 'failed',
        detail: msg,
      })
      return { status: 'failed', error: msg }
    }
  }

  return { status: 'done' }
}

async function shouldSkipOutboundMessage(
  db: ReturnType<typeof supabaseAdmin>,
  args: ExecuteArgs
): Promise<string | null> {
  if (args.context?.suppressReplies) {
    return 'skipped: replies suppressed by conversational brain'
  }
  if (args.contactId) {
    const { data: tagRows, error } = await db
      .from('contact_tags')
      .select('tag_id, tags!inner(name)')
      .eq('contact_id', args.contactId)
    // Not knowing is not permission to message them.
    if (error) throw new Error(`opt-out check failed: ${error.message}`)
    const optedOut = (tagRows ?? []).some((row) => {
      const tag = (row as { tags?: { name?: string } | { name?: string }[] }).tags
      return isOptOutTagName((Array.isArray(tag) ? tag[0] : tag)?.name)
    })
    if (optedOut) {
      return 'skipped: contact has opted out'
    }
  }
  return null
}

async function runStep(step: AutomationStep, args: ExecuteArgs): Promise<string> {
  const db = supabaseAdmin()

  switch (step.step_type) {
    case 'send_message': {
      const skip = await shouldSkipOutboundMessage(db, args)
      if (skip) return skip

      const cfg = step.step_config as SendMessageStepConfig
      if (!args.contactId) throw new Error('send_message needs a contact')
      const text = interpolate(cfg.text, args)
      if (!text.trim()) throw new Error('send_message has empty text')
      const conversationId = await resolveConversationId(args)
      const { whatsapp_message_id } = await engineSendText({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        text,
      })
      return `sent via Meta (${whatsapp_message_id})`
    }

    case 'send_buttons':
    case 'send_list': {
      const skip = await shouldSkipOutboundMessage(db, args)
      if (skip) return skip

      const payload = step.step_config as SendButtonsStepConfig | SendListStepConfig
      if (!args.contactId) throw new Error(`${step.step_type} needs a contact`)
      // Validate against Meta's limits before the network call so a bad
      // payload surfaces as a clear failed-step detail rather than a raw
      // Meta 400 mid-conversation.
      const check = validateInteractivePayload(payload)
      if (!check.ok) throw new Error(check.error)
      const conversationId = await resolveConversationId(args)
      const { whatsapp_message_id } = await engineSendInteractive({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        payload,
      })
      return `interactive sent via Meta (${whatsapp_message_id})`
    }

    case 'send_template': {
      const skip = await shouldSkipOutboundMessage(db, args)
      if (skip) return skip

      const cfg = step.step_config as SendTemplateStepConfig
      if (!args.contactId) throw new Error('send_template needs a contact')
      if (!cfg.template_name) throw new Error('send_template needs template_name')
      const conversationId = await resolveConversationId(args)
      // Meta templates use positional {{1}}, {{2}}, … placeholders, so
      // we MUST emit params in strict numeric order. Lexicographic sort
      // of "1", "2", …, "10" yields "1", "10", "2", … which silently
      // scrambles every template with ≥10 variables.
      const params = cfg.variables
        ? Object.keys(cfg.variables)
            .sort((a, b) => {
              const na = Number(a)
              const nb = Number(b)
              const aNum = Number.isFinite(na)
              const bNum = Number.isFinite(nb)
              if (aNum && bNum) return na - nb
              if (aNum) return -1
              if (bNum) return 1
              return a.localeCompare(b)
            })
            .map((k) => interpolate(String(cfg.variables![k]), args))
        : []
      const { whatsapp_message_id } = await engineSendTemplate({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        templateName: cfg.template_name,
        language: cfg.language,
        params,
      })
      return `template sent via Meta (${whatsapp_message_id})`
    }

    case 'add_tag': {
      const cfg = step.step_config as TagStepConfig
      if (!args.contactId || !cfg.tag_id) throw new Error('add_tag needs contact + tag_id')
      const added = await addContactTagIfAbsent(db, {
        accountId: args.automation.account_id,
        contactId: args.contactId,
        tagId: cfg.tag_id,
      })
      if (!added) return `tag ${cfg.tag_id} already present`

      const depth = getTagChainDepth(args.context)
      if (depth >= MAX_TAG_CHAIN_DEPTH) {
        console.warn('[automations] tag_added chain depth limit reached', {
          automationId: args.automation.id,
          contactId: args.contactId,
          tagId: cfg.tag_id,
          depth,
        })
        return `tag ${cfg.tag_id} added; tag_added dispatch skipped at depth ${depth}`
      }

      await runAutomationsForTrigger({
        accountId: args.automation.account_id,
        triggerType: 'tag_added',
        contactId: args.contactId,
        context: {
          ...args.context,
          tag_id: cfg.tag_id,
          vars: {
            ...(args.context.vars ?? {}),
            _tag_chain_depth: depth + 1,
          },
        },
      })
      return `tag ${cfg.tag_id} added and tag_added dispatched`
    }

    case 'remove_tag': {
      // See add_tag: tenant scoping relies on the runAutomationsForTrigger
      // ownership guard, since contact_tags carries no account_id.
      const cfg = step.step_config as TagStepConfig
      if (!args.contactId || !cfg.tag_id) throw new Error('remove_tag needs contact + tag_id')
      const { error } = await db
        .from('contact_tags')
        .delete()
        .eq('contact_id', args.contactId)
        .eq('tag_id', cfg.tag_id)
      if (error) throw new Error(`could not remove tag: ${error.message}`)
      return `tag ${cfg.tag_id} removed`
    }

    case 'assign_conversation': {
      const cfg = step.step_config as AssignConversationStepConfig
      if (!args.contactId) throw new Error('assign_conversation needs a contact')
      let agentId = cfg.agent_id
      const { data: current, error: currentError } = await db
        .from('conversations')
        .select('id, assigned_agent_id')
        .eq('account_id', args.automation.account_id)
        .eq('contact_id', args.contactId)
        .maybeSingle()
      if (currentError) throw new Error(`could not load the conversation: ${currentError.message}`)
      if (!current) return 'no conversation to assign'
      if (cfg.mode === 'round_robin') {
        agentId = await nextRoundRobinAgent(
          args.automation.account_id,
          current.assigned_agent_id,
        )
      } else if (agentId) {
        // Verify the target agent is a member of this account.
        const { data: member } = await db
          .from('profiles')
          .select('user_id')
          .eq('account_id', args.automation.account_id)
          .eq('user_id', agentId)
          .maybeSingle()
        if (!member) throw new Error('assign_conversation: agent not in account')
      }
      if (!agentId) return 'no agent resolved'
      const { error } = await db
        .from('conversations')
        .update({ assigned_agent_id: agentId })
        .eq('account_id', args.automation.account_id)
        .eq('id', current.id)
      if (error) throw new Error(`could not assign conversation: ${error.message}`)
      if (current.assigned_agent_id !== agentId) {
        await dispatchConversationAssigned({
          accountId: args.automation.account_id,
          contactId: args.contactId,
          conversationId: current.id,
          agentId,
          context: args.context,
        })
      }
      return `assigned to ${agentId}`
    }

    case 'update_contact_field': {
      const cfg = step.step_config as UpdateContactFieldStepConfig
      if (!args.contactId) throw new Error('update_contact_field needs a contact')
      // Resolve workflow variables ({{ vars.* }}, {{ message.text }}) so custom
      // values can be populated dynamically from the triggering context.
      const value = interpolate(cfg.value, args)

      // Custom fields are encoded as `custom:<custom_field_id>`; anything else
      // is a built-in contact column.
      if (cfg.field.startsWith('custom:')) {
        const customFieldId = cfg.field.slice('custom:'.length)
        if (!customFieldId) {
          return `field ${cfg.field} not writable from automations`
        }
        // Defense in depth: the service-role client bypasses RLS, so confirm
        // the field definition belongs to this account before writing.
        const { data: field } = await db
          .from('custom_fields')
          .select('id')
          .eq('id', customFieldId)
          .eq('account_id', args.automation.account_id)
          .maybeSingle()
        if (!field) {
          return `field ${cfg.field} not writable from automations`
        }
        // Upsert on the table's UNIQUE(contact_id, custom_field_id) so repeated
        // runs overwrite rather than duplicate. Tenancy is enforced above and,
        // for the contact side, by the entry-point ownership guard.
        const { error } = await db
          .from('contact_custom_values')
          .upsert(
            { contact_id: args.contactId, custom_field_id: customFieldId, value },
            { onConflict: 'contact_id,custom_field_id' },
          )
        if (error) throw new Error(`could not update the field: ${error.message}`)
        return `custom field updated`
      }

      const allowed = new Set(['name', 'email', 'company'])
      if (!allowed.has(cfg.field)) {
        return `field ${cfg.field} not writable from automations`
      }
      // Defense in depth: scope the service-role write to the account so
      // a future caller that skips the entry-point ownership guard still
      // cannot write across tenants.
      const { error } = await db
        .from('contacts')
        .update({ [cfg.field]: value, updated_at: new Date().toISOString() })
        .eq('id', args.contactId)
        .eq('account_id', args.automation.account_id)
      if (error) throw new Error(`could not update the field: ${error.message}`)
      return `${cfg.field} updated`
    }

    case 'create_deal': {
      const cfg = step.step_config as CreateDealStepConfig
      if (!cfg.pipeline_id || !cfg.stage_id) throw new Error('create_deal needs pipeline + stage')
      // Verify pipeline and stage belong to this account so service-role
      // writes cannot attach foreign pipeline/stage UUIDs.
      const { data: ownedPipeline } = await db
        .from('pipelines')
        .select('id')
        .eq('id', cfg.pipeline_id)
        .eq('account_id', args.automation.account_id)
        .maybeSingle()
      if (!ownedPipeline) throw new Error('create_deal: pipeline not in account')
      const { data: ownedStage } = await db
        .from('pipeline_stages')
        .select('id')
        .eq('id', cfg.stage_id)
        .eq('pipeline_id', cfg.pipeline_id)
        .maybeSingle()
      if (!ownedStage) throw new Error('create_deal: stage not in pipeline')

      const { data: acct } = await db
        .from('accounts')
        .select('default_currency')
        .eq('id', args.automation.account_id)
        .maybeSingle()
      const { error } = await db.from('deals').insert({
        // Tenancy + audit, same split as automation_logs above.
        account_id: args.automation.account_id,
        user_id: args.automation.user_id,
        pipeline_id: cfg.pipeline_id,
        stage_id: cfg.stage_id,
        contact_id: args.contactId,
        title: interpolate(cfg.title, args),
        value: cfg.value ?? 0,
        currency: acct?.default_currency ?? 'USD',
        status: 'open',
      })
      if (error) throw new Error(`could not create the deal: ${error.message}`)
      return 'deal created'
    }

    case 'send_webhook': {
      const cfg = step.step_config as SendWebhookStepConfig
      if (!cfg.url) throw new Error('send_webhook needs url')
      // SSRF guard: the URL and headers are account-controlled and the
      // server makes the request, so refuse any destination that resolves
      // to a private / loopback / link-local / reserved address. Mirrors
      // the webhook_endpoints delivery path (see lib/webhooks/deliver.ts).
      if (!(await isDeliverableUrl(cfg.url))) {
        throw new Error('send_webhook: destination not allowed')
      }
      const contentType = Object.entries(cfg.headers ?? {}).find(
        ([name]) => name.toLowerCase() === 'content-type',
      )?.[1]
      // Placeholders carry customer-typed text. In a JSON body it has to
      // be escaped, or a quote in a message breaks the payload — or adds
      // fields of the sender's choosing. Without a Content-Type of its own
      // the template says which it is: JSON, or plain text left as typed.
      const isJson = contentType
        ? /json/i.test(contentType)
        : /^\s*[{["]/.test(cfg.body_template ?? '')
      const body = cfg.body_template
        ? interpolate(
            cfg.body_template,
            args,
            isJson ? (v) => JSON.stringify(v).slice(1, -1) : undefined,
          )
        : JSON.stringify(args.context)
      const res = await fetch(cfg.url, {
        method: 'POST',
        headers: {
          ...(contentType ? {} : { 'content-type': 'application/json' }),
          ...(cfg.headers ?? {}),
        },
        body,
        // Do NOT follow redirects — a public URL could 3xx-bounce to an
        // internal address, defeating the guard above. Bound the request
        // so a hung/slow internal host can't tie up the runner.
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(`webhook returned ${res.status}`)
      return `webhook ${res.status}`
    }

    case 'close_conversation': {
      if (!args.contactId) throw new Error('close_conversation needs a contact')
      const { error } = await db
        .from('conversations')
        .update({ status: 'closed', updated_at: new Date().toISOString() })
        .eq('account_id', args.automation.account_id)
        .eq('contact_id', args.contactId)
      if (error) throw new Error(`could not close the conversation: ${error.message}`)
      return 'conversation closed'
    }

    default:
      return `unknown step: ${step.step_type}`
  }
}

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------

/**
 * Pick the conversation a send-type step should use. Prefer the id the
 * webhook handed us (it's the one that just got the inbound message);
 * fall back to the contact's conversation for resumed/wait paths and
 * manual engine POSTs. Throws if none exists — send steps have
 * no meaningful target without a conversation.
 */
async function resolveConversationId(args: ExecuteArgs): Promise<string> {
  const fromCtx = args.context.conversation_id
  if (fromCtx) {
    // Defense in depth: verify the conversation belongs to this account (and contact).
    let verify = supabaseAdmin()
      .from('conversations')
      .select('id')
      .eq('id', fromCtx)
      .eq('account_id', args.automation.account_id)
    if (args.contactId) {
      verify = verify.eq('contact_id', args.contactId)
    }
    const { data: owned } = await verify.maybeSingle()
    if (owned?.id) return owned.id as string
    throw new Error('cannot send: conversation does not belong to this account')
  }
  if (!args.contactId) throw new Error('cannot resolve conversation: no contact')
  const { data, error } = await supabaseAdmin()
    .from('conversations')
    .select('id')
    .eq('account_id', args.automation.account_id)
    .eq('contact_id', args.contactId)
    .maybeSingle()
  if (error) throw new Error(`conversation lookup failed: ${error.message}`)
  if (!data?.id) {
    const prefix = args.triggerEvent === 'tag_added'
      ? 'tag_added automation cannot send'
      : 'cannot send'
    throw new Error(`${prefix}: contact has no existing conversation`)
  }
  return data.id as string
}

/** Letter, digit or underscore in any script — the "inside a word" test. */
const WORD_CHAR = '[\\p{L}\\p{N}_]'

/**
 * Whole-word keyword test, behind `match_type: 'word'` (issue #409 — a
 * one-letter keyword under `contains` fires on every message containing
 * that letter, e.g. "k" on "thanks").
 *
 * Deliberately NOT `\b`, which is defined against `[A-Za-z0-9_]` and so
 * breaks two cases that matter for WhatsApp traffic:
 *
 *   - A keyword carrying punctuation: `/\bhi!\b/` demands a word character
 *     after the "!", so it never matches "say hi!".
 *   - Any non-Latin script: every character of "안녕" is a non-word
 *     character to `\b`, so `/\b안녕\b/` matches nothing at all.
 *
 * Unicode-aware lookarounds handle both. Note this really is word-based:
 * it won't find "안녕" inside "안녕하세요", because a language that doesn't
 * delimit words with spaces has no word edge there. That's what `contains`
 * is for, and it stays the default.
 *
 * Exported for direct unit testing of the escaping / boundary edges.
 */
export function matchesWholeWord(
  text: string,
  keyword: string,
  caseSensitive = false,
): boolean {
  if (!keyword) return false
  // The keyword is account-supplied free text, so metacharacters have to
  // be literal — otherwise "(" is an unterminated group and RegExp throws.
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(
    `(?<!${WORD_CHAR})${escaped}(?!${WORD_CHAR})`,
    caseSensitive ? 'u' : 'iu',
  )
  return pattern.test(text)
}

export function triggerMatches(automation: Automation, ctx: AutomationContext | undefined): boolean {
  if (automation.trigger_type === 'keyword_match') {
    const cfg = automation.trigger_config as KeywordMatchTriggerConfig
    if (!cfg?.keywords || cfg.keywords.length === 0) return false
    const text = (ctx?.message_text ?? '').toString()
    if (!text) return false
    if (cfg.match_type === 'word') {
      return cfg.keywords.some((raw) =>
        matchesWholeWord(text, raw, cfg.case_sensitive),
      )
    }
    const haystack = cfg.case_sensitive ? text : text.toLowerCase()
    return cfg.keywords.some((raw) => {
      const k = cfg.case_sensitive ? raw : raw.toLowerCase()
      return cfg.match_type === 'exact' ? haystack === k : haystack.includes(k)
    })
  }

  // Match on the tapped button / list-row id (exact). Lets multi-step
  // menus be chained: automation A sends buttons, automation B fires on
  // the reply id and sends the next step.
  if (automation.trigger_type === 'interactive_reply') {
    const cfg = automation.trigger_config as InteractiveReplyTriggerConfig
    const replyId = ctx?.interactive_reply_id
    if (!replyId || !Array.isArray(cfg?.reply_ids) || cfg.reply_ids.length === 0) {
      return false
    }
    return cfg.reply_ids.includes(replyId)
  }

  if (automation.trigger_type === 'tag_added') {
    const cfg = automation.trigger_config as TagTriggerConfig
    const tagId = ctx?.tag_id
    return Boolean(tagId && cfg?.tag_id && cfg.tag_id === tagId)
  }

  return true
}

async function evaluateCondition(cfg: ConditionStepConfig, args: ExecuteArgs): Promise<boolean> {
  const db = supabaseAdmin()
  switch (cfg.subject) {
    case 'tag_presence': {
      if (!args.contactId || !cfg.operand) return false
      // contact_tags has no account_id column (its RLS keys off the parent
      // contact), so tenant scoping here relies on the contact-ownership
      // guard in runAutomationsForTrigger.
      const { count } = await db
        .from('contact_tags')
        .select('id', { count: 'exact', head: true })
        .eq('contact_id', args.contactId)
        .eq('tag_id', cfg.operand)
      return (count ?? 0) > 0
    }
    case 'contact_field': {
      if (!args.contactId || !cfg.operand) return false
      if (cfg.operand.startsWith('custom:')) {
        const customFieldId = cfg.operand.slice('custom:'.length)
        if (!customFieldId) return false
        const { data: field } = await db
          .from('custom_fields')
          .select('id')
          .eq('id', customFieldId)
          .eq('account_id', args.automation.account_id)
          .maybeSingle()
        if (!field) return false
        const { data: cv } = await db
          .from('contact_custom_values')
          .select('value')
          .eq('contact_id', args.contactId)
          .eq('custom_field_id', customFieldId)
          .maybeSingle()
        const val = (cv as { value?: string | null } | null)?.value
        return val != null && String(val) === String(cfg.value ?? '')
      }
      const ALLOWED_CONTACT_FIELDS = new Set(['name', 'email', 'phone', 'company'])
      if (!ALLOWED_CONTACT_FIELDS.has(cfg.operand)) return false
      // Scope to the account + allowlisted column so PostgREST select syntax
      // cannot be injected via `cfg.operand`.
      const { data } = await db
        .from('contacts')
        .select(cfg.operand)
        .eq('id', args.contactId)
        .eq('account_id', args.automation.account_id)
        .maybeSingle()
      const v = (data as Record<string, unknown> | null)?.[cfg.operand]
      return v != null && String(v) === String(cfg.value ?? '')
    }
    case 'message_content': {
      const text = (args.context.message_text ?? '').toString()
      const needle = (cfg.value || cfg.operand || '').trim().toLowerCase()
      return needle !== '' && text.toLowerCase().includes(needle)
    }
    case 'time_of_day': {
      // operand form "HH:mm-HH:mm" — true if now is within that window
      // (supports over-midnight ranges like "18:00-09:00").
      const [from, to] = (cfg.operand ?? '').split('-')
      if (!from || !to) return false
      const now = new Date()
      const { hour, minute } = isTimeZone(cfg.timezone)
        ? wallClock(now, cfg.timezone)
        : { hour: now.getHours(), minute: now.getMinutes() }
      const mins = hour * 60 + minute
      const parse = (s: string) => {
        const [h, m] = s.split(':').map(Number)
        return (h || 0) * 60 + (m || 0)
      }
      const f = parse(from)
      const t = parse(to)
      return f <= t ? mins >= f && mins < t : mins >= f || mins < t
    }
    default:
      return false
  }
}

/**
 * The member who can answer customers and has the least on their plate:
 * that keeps the share even as people join, leave or finish at different
 * speeds. Ties go to whoever joined first. Someone already on the
 * conversation keeps it.
 */
async function nextRoundRobinAgent(
  accountId: string,
  current: string | null,
): Promise<string | undefined> {
  const db = supabaseAdmin()
  const { data: members, error } = await db
    .from('profiles')
    .select('user_id')
    .eq('account_id', accountId)
    .in('account_role', ['owner', 'admin', 'agent'])
    .order('created_at', { ascending: true })
  if (error) throw new Error(`could not load the team: ${error.message}`)
  if (current && members?.some((m) => m.user_id === current)) return current
  const load = await Promise.all(
    (members ?? []).map(async ({ user_id }) => {
      const { count, error: countError } = await db
        .from('conversations')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('assigned_agent_id', user_id)
        .neq('status', 'closed')
      if (countError) throw new Error(`could not count open work: ${countError.message}`)
      return { userId: user_id as string, open: count ?? 0 }
    }),
  )
  return load.sort((a, b) => a.open - b.open)[0]?.userId
}

function waitMs(cfg: WaitStepConfig): number {
  const unitMs = cfg.unit === 'days' ? 86_400_000 : cfg.unit === 'hours' ? 3_600_000 : 60_000
  return Math.max(1_000, cfg.amount * unitMs)
}

const CONTACT_FIELDS = new Set(['id', 'name', 'phone', 'email', 'company'])

async function withContactFields(step: AutomationStep, args: ExecuteArgs): Promise<ExecuteArgs> {
  if (!args.contactId || !/\{\{\s*contact\./.test(JSON.stringify(step.step_config))) return args
  const { data, error } = await supabaseAdmin()
    .from('contacts')
    .select([...CONTACT_FIELDS].join(', '))
    .eq('id', args.contactId)
    .eq('account_id', args.automation.account_id)
    .maybeSingle()
  if (error) throw new Error(`could not load the contact: ${error.message}`)
  return { ...args, contact: (data as unknown as Record<string, unknown> | null) ?? {} }
}

function interpolate(
  s: string,
  args: ExecuteArgs,
  escape: (value: string) => string = (value) => value,
): string {
  return s.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => {
    const [ns, prop] = String(key).split('.')
    if (ns === 'message' && prop === 'text') return escape(String(args.context.message_text ?? ''))
    if (ns === 'vars' && prop) return escape(String(args.context.vars?.[prop] ?? ''))
    if (ns === 'contact' && CONTACT_FIELDS.has(prop)) return escape(String(args.contact?.[prop] ?? ''))
    return ''
  })
}

async function appendResults(
  logId: string | null,
  newItems: AutomationLogStepResult[],
  status: 'success' | 'partial' | 'failed',
  errorMessage: string | null,
) {
  if (!logId) return
  const db = supabaseAdmin()
  const { data: existing } = await db
    .from('automation_logs')
    .select('steps_executed, status')
    .eq('id', logId)
    .single()
  const merged = [
    ...((existing?.steps_executed as AutomationLogStepResult[] | undefined) ?? []),
    ...newItems,
  ]
  const update: Record<string, unknown> = { steps_executed: merged, status }
  if (errorMessage) update.error_message = errorMessage
  await db.from('automation_logs').update(update).eq('id', logId)
}

async function finalizeLog(
  logId: string | null,
  status: 'success' | 'partial' | 'failed',
  errorMessage: string | null,
) {
  if (!logId) return
  await supabaseAdmin()
    .from('automation_logs')
    .update({ status, error_message: errorMessage })
    .eq('id', logId)
}

async function markPending(id: string, status: 'done' | 'failed') {
  await supabaseAdmin()
    .from('automation_pending_executions')
    .update({ status })
    .eq('id', id)
}
