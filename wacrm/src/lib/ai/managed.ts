/**
 * The platform's own AI key, offered to accounts that don't bring one.
 *
 * On when `AI_MANAGED_MONTHLY_LIMIT` is a positive number and
 * `GEMINI_API_KEY` is set. Needs migration 062.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from './admin-client'
import { AiError } from './types'

let warnedInvalidLimit = false

/** AI calls each account may make per month on the platform key, or null when not offered. */
export function managedMonthlyLimit(): number | null {
  const raw = process.env.AI_MANAGED_MONTHLY_LIMIT?.trim() ?? ''
  const limit = /^\d+$/.test(raw) ? Number(raw) : 0
  if (raw && !/^\d+$/.test(raw) && !warnedInvalidLimit) {
    warnedInvalidLimit = true
    console.warn(
      `[ai managed] AI_MANAGED_MONTHLY_LIMIT="${raw}" is not a whole number — the platform key is not offered.`,
    )
  }
  const hasKey = Boolean(
    process.env.GEMINI_API_KEY?.trim() || process.env.GEMINI_API_KEY_2?.trim(),
  )
  return hasKey && limit > 0 ? limit : null
}

/**
 * Take one call from the account's allowance. Throws when it is used up,
 * or when it can't be checked: an uncounted call is the platform's money.
 */
export async function claimManagedCall(
  accountId: string,
  monthlyLimit: number,
): Promise<void> {
  const { data, error } = await supabaseAdmin().rpc('claim_managed_ai_call', {
    p_account_id: accountId,
    p_limit: monthlyLimit,
  })
  if (error) {
    console.error('[ai managed] quota check failed:', error)
    throw new AiError('The AI allowance could not be checked.', {
      code: 'quota_unavailable',
      status: 503,
    })
  }
  if (data !== true) {
    throw new AiError('This month’s AI allowance is used up.', {
      code: 'quota_exceeded',
      status: 429,
    })
  }
}

/** First day of the current allowance month (UTC), as migration 062 stores it. */
function currentPeriod(): string {
  return `${new Date().toISOString().slice(0, 7)}-01`
}

/** Calls the account has used this month, or null when that can't be read. */
export async function managedCallsUsed(
  db: SupabaseClient,
  accountId: string,
): Promise<number | null> {
  const { data, error } = await db
    .from('ai_managed_usage')
    .select('calls')
    .eq('account_id', accountId)
    .eq('period', currentPeriod())
    .maybeSingle()
  if (error) {
    console.error('[ai managed] usage lookup failed:', error)
    return null
  }
  return data?.calls ?? 0
}

const QUOTA_ALERT_TITLE = 'AI allowance used up'

/**
 * Tell the account's owner and admins, once a month, that customers are no
 * longer getting AI replies. Links to the conversation left waiting.
 * Best-effort: never throws.
 */
export async function notifyQuotaExceeded(
  db: SupabaseClient,
  args: { accountId: string; conversationId: string; contactId: string },
): Promise<void> {
  try {
    const { data: already, error: lookupErr } = await db
      .from('notifications')
      .select('id')
      .eq('account_id', args.accountId)
      .eq('title', QUOTA_ALERT_TITLE)
      .gte('created_at', currentPeriod())
      .limit(1)
    if (lookupErr) throw lookupErr
    if (already && already.length > 0) return

    const { data: admins, error: adminErr } = await db
      .from('profiles')
      .select('user_id')
      .eq('account_id', args.accountId)
      .in('account_role', ['owner', 'admin'])
    if (adminErr) throw adminErr
    if (!admins || admins.length === 0) return

    const { error } = await db.from('notifications').insert(
      admins.map((a) => ({
        account_id: args.accountId,
        user_id: a.user_id,
        type: 'jarvis_alert',
        conversation_id: args.conversationId,
        contact_id: args.contactId,
        title: QUOTA_ALERT_TITLE,
        body: 'Customers are not getting AI replies until next month. Answer them from the inbox, or add your own AI key under AI Agents.',
      })),
    )
    if (error) throw error
  } catch (err) {
    console.error('[ai managed] quota alert failed:', err)
  }
}
