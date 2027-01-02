/**
 * The platform's own AI key, offered to accounts that don't bring one.
 *
 * On when `AI_MANAGED_MONTHLY_LIMIT` is a positive number and
 * `GEMINI_API_KEY` is set. Needs migration 062.
 */
import { supabaseAdmin } from './admin-client'
import { AiError } from './types'

/** AI calls each account may make per month on the platform key, or null when not offered. */
export function managedMonthlyLimit(): number | null {
  const limit = Math.floor(Number(process.env.AI_MANAGED_MONTHLY_LIMIT))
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
