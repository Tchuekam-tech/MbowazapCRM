// Scheduled runs, assignment and what a step can read about the contact,
// against a database that keeps state.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeDb } from '@/lib/mbowazap/testing/fake-supabase'

const h = vi.hoisted(() => ({ db: null as unknown as FakeDb }))
vi.mock('./admin-client', () => ({ supabaseAdmin: () => h.db.client() }))
vi.mock('./meta-send', () => ({
  engineSendText: vi.fn(async () => ({ whatsapp_message_id: 'm1' })),
  engineSendTemplate: vi.fn(),
  engineSendInteractive: vi.fn(),
}))
vi.mock('@/lib/webhooks/ssrf', () => ({ isDeliverableUrl: async () => true }))

import {
  dispatchConversationAssigned,
  runAutomationsForTrigger,
  runDueScheduledAutomations,
} from './engine'
import { engineSendText } from './meta-send'

const sendText = vi.mocked(engineSendText)
const webhook = vi.fn<(url: string, init: RequestInit) => Promise<{ ok: boolean; status: number }>>(async () => ({
  ok: true,
  status: 200,
}))

const LONG_AGO = '2020-01-01T00:00:00.000Z'
const automation = (id: string, trigger_type: string, over: Record<string, unknown> = {}) => ({
  id,
  account_id: 'a1',
  user_id: 'u1',
  trigger_type,
  trigger_config: {},
  is_active: true,
  last_executed_at: null,
  updated_at: LONG_AGO,
  ...over,
})
const step = (automation_id: string, position: number, step_type: string, step_config: object) => ({
  id: `${automation_id}-${position}`,
  automation_id,
  parent_step_id: null,
  branch: null,
  position,
  step_type,
  step_config,
})
const hook = (automationId: string, position = 0) =>
  step(automationId, position, 'send_webhook', { url: `https://hooks.test/${automationId}` })

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', webhook)
  h.db = new FakeDb()
  h.db.seed('contacts', [
    { id: 'k1', account_id: 'a1', name: 'Awa', phone: '+237600000001', email: null, company: 'Ndole & "Co"' },
  ])
  h.db.seed('conversations', [
    { id: 'c1', account_id: 'a1', contact_id: 'k1', status: 'open', assigned_agent_id: null },
  ])
})

describe('time_based automations', () => {
  const NOW = new Date('2026-03-02T09:00:20Z')
  const seed = (over: Record<string, unknown> = {}) => {
    h.db.seed('automations', [automation('daily', 'time_based', { trigger_config: { schedule: '09:00' }, ...over })])
    h.db.seed('automation_steps', [hook('daily')])
  }

  it('run once per slot, however many ticks see it', async () => {
    seed()
    const [a, b] = await Promise.all([runDueScheduledAutomations(NOW), runDueScheduledAutomations(NOW)])
    expect(a + b).toBe(1)
    expect(await runDueScheduledAutomations(new Date('2026-03-02T09:01:20Z'))).toBe(0)
    expect(await runDueScheduledAutomations(new Date('2026-03-03T09:00:20Z'))).toBe(1)
    expect(webhook).toHaveBeenCalledTimes(2)
    expect(h.db.rows('automation_logs')[0]).toMatchObject({
      trigger_event: 'time_based',
      contact_id: null,
      status: 'success',
    })
  })

  it('wait for the next slot when switched on or edited after this one', async () => {
    seed({ updated_at: '2026-03-02T09:05:00.000Z' })
    expect(await runDueScheduledAutomations(new Date('2026-03-02T09:06:00Z'))).toBe(0)
  })

  it('stay quiet when off, not due or unreadable', async () => {
    seed({ is_active: false })
    h.db.seed('automations', [
      automation('later', 'time_based', { trigger_config: { schedule: '10:00' } }),
      automation('broken', 'time_based', { trigger_config: { schedule: 'soon' } }),
    ])
    expect(await runDueScheduledAutomations(NOW)).toBe(0)
  })
})

describe('assign_conversation', () => {
  const assign = (config: object) => {
    h.db.seed('automations', [automation('assign', 'keyword_match', { trigger_config: { keywords: ['help'] } })])
    h.db.seed('automation_steps', [step('assign', 0, 'assign_conversation', config)])
  }
  const go = () =>
    runAutomationsForTrigger({
      accountId: 'a1',
      triggerType: 'keyword_match',
      contactId: 'k1',
      context: { message_text: 'help', conversation_id: 'c1' },
    })
  const member = (user_id: string, account_role: string, created_at: string) => ({
    account_id: 'a1', user_id, account_role, created_at,
  })
  const busy = (agent: string, n: number, status = 'open') =>
    h.db.seed('conversations', Array.from({ length: n }, (_, i) => ({
      id: `${agent}-${status}-${i}`, account_id: 'a1', contact_id: `x-${agent}-${i}`, status, assigned_agent_id: agent,
    })))
  const assignee = () => h.db.rows('conversations').find((c) => c.id === 'c1')?.assigned_agent_id

  beforeEach(() => {
    h.db.seed('profiles', [
      member('viewer', 'viewer', '2026-01-01'),
      member('ann', 'owner', '2026-01-02'),
      member('ben', 'agent', '2026-01-03'),
      { account_id: 'a2', user_id: 'stranger', account_role: 'agent', created_at: '2025-01-01' },
    ])
  })

  it('round-robin gives the conversation to the least busy member who can answer', async () => {
    assign({ mode: 'round_robin' })
    busy('ann', 2)
    busy('ben', 1)
    busy('ben', 5, 'closed')
    await go()
    expect(assignee()).toBe('ben')
  })

  it('round-robin leaves a conversation with whoever has it, unless they left', async () => {
    assign({ mode: 'round_robin' })
    h.db.rows('conversations')[0].assigned_agent_id = 'ben'
    busy('ben', 3)
    await go()
    expect(assignee()).toBe('ben')
    h.db.rows('conversations')[0].assigned_agent_id = 'gone'
    await go()
    expect(assignee()).toBe('ann')
  })

  it('runs conversation_assigned automations, only when the assignee changes', async () => {
    assign({ mode: 'specific', agent_id: 'ben' })
    h.db.seed('automations', [automation('told', 'conversation_assigned')])
    h.db.seed('automation_steps', [hook('told')])
    await go()
    await go()
    expect(webhook).toHaveBeenCalledOnce()
    expect(JSON.parse(webhook.mock.calls[0][1].body as string)).toMatchObject({
      conversation_id: 'c1',
      agent_id: 'ben',
    })
  })

  it('does not let two automations pass a conversation back and forth forever', async () => {
    h.db.seed('automations', [automation('to-ann', 'conversation_assigned'), automation('to-ben', 'conversation_assigned')])
    h.db.seed('automation_steps', [
      step('to-ann', 0, 'assign_conversation', { mode: 'specific', agent_id: 'ann' }),
      step('to-ben', 0, 'assign_conversation', { mode: 'specific', agent_id: 'ben' }),
    ])
    await dispatchConversationAssigned({ accountId: 'a1', contactId: 'k1', conversationId: 'c1', agentId: 'ann' })
    expect(h.db.rows('automation_logs').length).toBeLessThan(20)
  })
})

describe('placeholders and conditions', () => {
  const run = (text = 'hi') =>
    runAutomationsForTrigger({
      accountId: 'a1',
      triggerType: 'new_message_received',
      contactId: 'k1',
      context: { message_text: text, conversation_id: 'c1' },
    })

  it('fill in the contact, escaped inside JSON', async () => {
    h.db.seed('automations', [automation('m', 'new_message_received')])
    h.db.seed('automation_steps', [
      step('m', 0, 'send_message', { text: 'Hi {{ contact.name }}{{contact.email}}{{contact.account_id}}!' }),
      step('m', 1, 'send_webhook', {
        url: 'https://hooks.test/m',
        body_template: '{"id":"{{ contact.id }}","company":"{{ contact.company }}"}',
      }),
    ])
    await run()
    expect(sendText.mock.calls[0][0].text).toBe('Hi Awa!')
    expect(JSON.parse(webhook.mock.calls[0][1].body as string)).toEqual({ id: 'k1', company: 'Ndole & "Co"' })
  })

  const branch = async (config: object, text?: string) => {
    h.db.seed('automations', [automation('if', 'new_message_received')])
    h.db.seed('automation_steps', [step('if', 0, 'condition', config)])
    await run(text)
    const log = h.db.rows('automation_logs').at(-1) as { steps_executed: { detail: string }[] }
    return log.steps_executed[0].detail
  }

  it('read a time window in its own zone', async () => {
    vi.useFakeTimers({ now: new Date('2026-01-15T08:30:00Z') })
    try {
      expect(await branch({ subject: 'time_of_day', operand: '09:00-10:00', timezone: 'Africa/Douala' })).toBe('branch=yes')
    } finally {
      vi.useRealTimers()
    }
  })

  it('look for the text of a message condition, never for nothing', async () => {
    expect(await branch({ subject: 'message_content', operand: '', value: 'price' }, 'The PRICE?')).toBe('branch=yes')
    h.db.tables.delete('automations')
    h.db.tables.delete('automation_steps')
    expect(await branch({ subject: 'message_content', operand: 'price', value: '' }, 'hello')).toBe('branch=no')
  })
})
