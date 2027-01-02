import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeDb } from '@/lib/mbowazap/testing/fake-supabase'

const h = vi.hoisted(() => ({
  db: null as unknown as FakeDb,
  requireRole: vi.fn(),
  assigned: vi.fn(),
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.requireRole,
  toErrorResponse: () => new Response('{}', { status: 403 }),
}))
vi.mock('@/lib/automations/engine', () => ({ dispatchConversationAssigned: h.assigned }))
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => unknown) => task(),
}))

import { PUT } from './route'

const CONV = '11111111-1111-4111-8111-111111111111'
const FOREIGN = '22222222-2222-4222-8222-222222222222'
const ANN = '33333333-3333-4333-8333-333333333333'
const STRANGER = '44444444-4444-4444-8444-444444444444'

const put = (agent_id: unknown, id = CONV) =>
  PUT(new Request('http://x', { method: 'PUT', body: JSON.stringify({ agent_id }) }), {
    params: Promise.resolve({ id }),
  })
const assignee = (id = CONV) => h.db.rows('conversations').find((c) => c.id === id)?.assigned_agent_id

beforeEach(() => {
  vi.clearAllMocks()
  h.db = new FakeDb()
  h.db.seed('conversations', [
    { id: CONV, account_id: 'a1', contact_id: 'k1', assigned_agent_id: null },
    { id: FOREIGN, account_id: 'a2', contact_id: 'k2', assigned_agent_id: null },
  ])
  h.db.seed('profiles', [
    { user_id: ANN, account_id: 'a1' },
    { user_id: STRANGER, account_id: 'a2' },
  ])
  h.requireRole.mockResolvedValue({ supabase: h.db.client(), accountId: 'a1', userId: 'me' })
})

describe('PUT /api/conversations/[id]/assignee', () => {
  it('assigns, and announces it once', async () => {
    expect((await put(ANN)).status).toBe(200)
    expect((await put(ANN)).status).toBe(200)
    expect(assignee()).toBe(ANN)
    expect(h.assigned).toHaveBeenCalledOnce()
    expect(h.assigned).toHaveBeenCalledWith({ accountId: 'a1', contactId: 'k1', conversationId: CONV, agentId: ANN })
  })

  it('unassigns without announcing anything', async () => {
    h.db.rows('conversations')[0].assigned_agent_id = ANN
    expect((await put(null)).status).toBe(200)
    expect(assignee()).toBeNull()
    expect(h.assigned).not.toHaveBeenCalled()
  })

  it('refuses outsiders, other workspaces, malformed ids and viewers', async () => {
    expect((await put(STRANGER)).status).toBe(400)
    expect((await put(ANN, FOREIGN)).status).toBe(404)
    expect((await put(ANN, 'nope')).status).toBe(404)
    expect((await put('nope')).status).toBe(400)
    expect((await put(undefined)).status).toBe(400)
    h.requireRole.mockRejectedValue(new Error('forbidden'))
    expect((await put(ANN)).status).toBe(403)
    expect(assignee()).toBeNull()
    expect(assignee(FOREIGN)).toBeNull()
  })
})
