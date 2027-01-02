import { after, NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { dispatchConversationAssigned } from '@/lib/automations/engine'
import { isUuid } from '@/lib/uuid'

/**
 * PUT /api/conversations/[id]/assignee  (agent+)
 *
 * Body: { agent_id: string | null } — null puts the conversation back in
 * the shared queue.
 *
 * Writes through the caller's own session: RLS decides which conversations
 * they can touch, and the notification trigger knows who did it. Goes
 * through the server so `conversation_assigned` automations run.
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const { id } = await params
    const body = await request.json().catch(() => null)
    const agentId = body?.agent_id
    if (agentId !== null && !isUuid(agentId)) {
      return NextResponse.json(
        { error: 'agent_id must be a member id or null' },
        { status: 400 },
      )
    }

    const { data: conversation, error } = isUuid(id)
      ? await supabase
          .from('conversations')
          .select('id, contact_id, assigned_agent_id')
          .eq('id', id)
          .eq('account_id', accountId)
          .maybeSingle()
      : { data: null, error: null }
    if (error) throw error
    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    if (agentId) {
      const { data: member, error: memberError } = await supabase
        .from('profiles')
        .select('user_id')
        .eq('account_id', accountId)
        .eq('user_id', agentId)
        .maybeSingle()
      if (memberError) throw memberError
      if (!member) {
        return NextResponse.json({ error: 'Not a member of this workspace' }, { status: 400 })
      }
    }

    const { data: updated, error: updateError } = await supabase
      .from('conversations')
      .update({ assigned_agent_id: agentId })
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id')
    if (updateError) throw updateError
    if (!updated?.length) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    if (agentId && agentId !== conversation.assigned_agent_id) {
      after(() =>
        dispatchConversationAssigned({
          accountId,
          contactId: conversation.contact_id,
          conversationId: id,
          agentId,
        }),
      )
    }
    return NextResponse.json({ assigned_agent_id: agentId })
  } catch (err) {
    return toErrorResponse(err)
  }
}
