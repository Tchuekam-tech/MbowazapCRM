import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { hasServiceRoleKey, supabaseAdmin } from '@/lib/automations/admin-client'
import { resumePendingExecution, runDueScheduledAutomations } from '@/lib/automations/engine'
import type { AutomationContext } from '@/lib/automations/engine'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const STALE_LOCK_MS = 10 * 60 * 1000 // 10 min

/**
 * Drain due `automation_pending_executions` rows, then start the
 * `time_based` automations whose time has come. Meant to be hit
 * on a schedule (Vercel Cron / external pinger) — requires a shared
 * secret via the `x-cron-secret` header to match
 * `AUTOMATION_CRON_SECRET`.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!hasServiceRoleKey()) {
    return NextResponse.json({ error: 'service role key not configured' }, { status: 503 })
  }
  const supplied = request.headers.get('x-cron-secret') ?? ''
  const suppliedBuf = Buffer.from(supplied)
  const expectedBuf = Buffer.from(expected)
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = supabaseAdmin()
  const nowIso = new Date().toISOString()
  const staleCutoff = new Date(Date.now() - STALE_LOCK_MS).toISOString()

  // Recover rows left stuck in `running` if a previous serverless invocation crashed.
  await admin
    .from('automation_pending_executions')
    .update({ status: 'pending', locked_at: null })
    .eq('status', 'running')
    .lt('locked_at', staleCutoff)

  const { data: due, error } = await admin
    .from('automation_pending_executions')
    .select('*')
    .eq('status', 'pending')
    .lte('run_at', nowIso)
    .order('run_at', { ascending: true })
    .limit(50)

  if (error) {
    console.error('[automations-cron] scan failed:', error.message)
    return NextResponse.json({ error: 'Failed to scan pending executions' }, { status: 500 })
  }

  let processed = 0
  for (const row of due ?? []) {
    const { data: claim } = await admin
      .from('automation_pending_executions')
      .update({ status: 'running', locked_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle()
    if (!claim) continue

    await resumePendingExecution({
      id: row.id as string,
      automation_id: row.automation_id as string,
      account_id: row.account_id as string,
      user_id: row.user_id as string,
      contact_id: (row.contact_id as string | null) ?? null,
      log_id: (row.log_id as string | null) ?? null,
      parent_step_id: (row.parent_step_id as string | null) ?? null,
      branch: (row.branch as 'yes' | 'no' | null) ?? null,
      next_step_position: row.next_step_position as number,
      context: (row.context as AutomationContext) ?? {},
    })
    processed++
  }

  let scheduled = 0
  try {
    scheduled = await runDueScheduledAutomations()
  } catch (err) {
    console.error('[automations-cron]', err instanceof Error ? err.message : err)
  }

  return NextResponse.json({ processed, scheduled })
}
