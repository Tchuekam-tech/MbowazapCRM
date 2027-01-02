import { describe, it, expect, vi, beforeEach } from 'vitest'
import { AiError, type AiConfig } from './types'

// Shared, hoisted mock state so the module mocks can close over it.
const h = vi.hoisted(() => ({
  dispatchConversationAssigned: vi.fn(),
  loadAiConfig: vi.fn(),
  buildConversationContext: vi.fn(),
  retrieveKnowledge: vi.fn(),
  generateReply: vi.fn(),
  notifyQuotaExceeded: vi.fn(),
  engineSendText: vi.fn(),
  loadAccountMetaCredentials: vi.fn(),
  sendTypingIndicator: vi.fn(),
  loadTransport: vi.fn(),
  state: {
    conv: null as Record<string, unknown> | null,
    autoResponders: [] as { id: string }[],
    claim: true as boolean,
    updatePayload: null as Record<string, unknown> | null,
    rpcCalls: [] as { name: string; args: unknown }[],
  },
}))

vi.mock('./config', () => ({ loadAiConfig: h.loadAiConfig }))
vi.mock('./context', () => ({ buildConversationContext: h.buildConversationContext }))
vi.mock('./knowledge', () => ({ retrieveKnowledge: h.retrieveKnowledge }))
vi.mock('./managed', () => ({ notifyQuotaExceeded: h.notifyQuotaExceeded }))
vi.mock('./generate', () => ({ generateReply: h.generateReply }))
// The real one queries the automations table: with Supabase configured, as
// in CI, the handoff tests waited on a network request.
vi.mock('@/lib/automations/engine', () => ({
  dispatchConversationAssigned: h.dispatchConversationAssigned,
}))
vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: h.engineSendText,
  loadAccountMetaCredentials: h.loadAccountMetaCredentials,
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTypingIndicator: h.sendTypingIndicator,
}))
vi.mock('@/lib/whatsapp/transport', () => ({
  loadTransport: h.loadTransport,
}))
vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'automations') {
        // .select().eq().eq().in().limit() → active auto-responders
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          limit: () =>
            Promise.resolve({ data: h.state.autoResponders, error: null }),
        }
        return chain
      }
      // conversations
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({ data: h.state.conv, error: null }),
          }),
        }),
        update: (payload: Record<string, unknown>) => {
          h.state.updatePayload = payload
          return {
            eq: () =>
              Object.assign(Promise.resolve({ error: null }), {
                is: () => Promise.resolve({ error: null }),
              }),
          }
        },
      }
    },
    rpc: (name: string, args: unknown) => {
      h.state.rpcCalls.push({ name, args })
      return Promise.resolve({ data: h.state.claim, error: null })
    },
  }),
}))

import { dispatchInboundToAiReply } from './auto-reply'
import { abortInFlightAi, AutomationBlockedError } from './reply-control'

const ARGS = {
  accountId: 'acct-1',
  conversationId: 'conv-1',
  contactId: 'contact-1',
  configOwnerUserId: 'user-1',
  inboundMessageId: 'wamid.inbound-1',
}

function aiConfig(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    provider: 'openai',
    model: 'gpt-test',
    apiKey: 'sk-test',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: true,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    embeddingsApiKey: null,
    ...overrides,
  }
}

beforeEach(() => {
  h.state.conv = {
    assigned_agent_id: null,
    ai_autoreply_disabled: false,
    ai_reply_count: 0,
  }
  h.state.autoResponders = []
  h.state.claim = true
  h.state.updatePayload = null
  h.state.rpcCalls = []
  h.notifyQuotaExceeded.mockReset()
  h.engineSendText.mockReset()
  h.generateReply.mockReset()
  h.loadAiConfig.mockResolvedValue(aiConfig())
  h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'hi' }])
  h.retrieveKnowledge.mockResolvedValue([])
  h.generateReply.mockResolvedValue({ text: 'Hello!', handoff: false })
  h.engineSendText.mockResolvedValue({ whatsapp_message_id: 'm1' })
  h.loadAccountMetaCredentials.mockResolvedValue({
    phoneNumberId: 'pn-1',
    accessToken: 'tok',
  })
  h.sendTypingIndicator.mockResolvedValue(undefined)
  // Most tests don't care which provider the account uses.
  h.loadTransport.mockRejectedValue(new Error('WhatsApp not configured'))
})

describe('dispatchInboundToAiReply — eligibility gates', () => {
  it('claims a slot and sends on the happy path', async () => {
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls).toEqual([
      {
        name: 'claim_ai_reply_slot_v2',
        args: {
          p_conversation_id: 'conv-1',
          p_max_replies: 3,
          p_expected_version: 1,
        },
      },
    ])
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', text: 'Hello!' }),
    )
  })

  it('grounds the reply in retrieved knowledge', async () => {
    h.retrieveKnowledge.mockResolvedValue(['Returns accepted within 30 days.'])
    await dispatchInboundToAiReply(ARGS)
    expect(h.retrieveKnowledge).toHaveBeenCalled()
    const systemPrompt = h.generateReply.mock.calls[0][0].systemPrompt as string
    expect(systemPrompt).toContain('Returns accepted within 30 days.')
  })

  it('stands down when an active message-level automation exists', async () => {
    h.state.autoResponders = [{ id: 'auto-1' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
  })

  it('claims against the automation_version Gate 1 saw', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: false,
      ai_reply_count: 0,
      automation_state: 'active',
      automation_version: 7,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls[0]).toMatchObject({
      name: 'claim_ai_reply_slot_v2',
      args: { p_expected_version: 7 },
    })
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ expectedVersion: 7 }),
    )
  })

  it('stands down quietly when Gate 5 blocks the send after a late takeover', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.engineSendText.mockRejectedValue(
      new AutomationBlockedError('version_mismatch: expected 1, got 2'),
    )
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it('still reports genuine send failures as errors', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.engineSendText.mockRejectedValue(new Error('Meta API error: 500'))
    await dispatchInboundToAiReply(ARGS)
    expect(error).toHaveBeenCalledWith(
      '[ai auto-reply] dispatch failed:',
      expect.any(Error),
    )
    error.mockRestore()
  })

  it('does not send when the atomic slot claim loses the race', async () => {
    h.state.claim = false
    await dispatchInboundToAiReply(ARGS)
    // It still attempts the claim, but the send is skipped.
    expect(h.state.rpcCalls).toHaveLength(1)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when AI is off / not configured', async () => {
    h.loadAiConfig.mockResolvedValue(null)
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when auto-reply is disabled for the account', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ autoReplyEnabled: false }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when a human agent is assigned', async () => {
    h.state.conv = {
      assigned_agent_id: 'agent-9',
      ai_autoreply_disabled: false,
      ai_reply_count: 0,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
  })

  it('skips when auto-reply was disabled on this conversation', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: true,
      ai_reply_count: 0,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when the per-conversation cap is reached', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: false,
      ai_reply_count: 3,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when there is nothing to reply to', async () => {
    h.buildConversationContext.mockResolvedValue([])
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — typing indicator (#527)', () => {
  it('shows "typing…" on the inbound wamid before calling the LLM', async () => {
    await dispatchInboundToAiReply(ARGS)
    expect(h.loadAccountMetaCredentials).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
    )
    expect(h.sendTypingIndicator).toHaveBeenCalledTimes(1)
    expect(h.sendTypingIndicator).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'tok',
      messageId: 'wamid.inbound-1',
    })
    // Ordering: the indicator goes out while the customer waits on the
    // model, not after the reply is already generated.
    const typingOrder = h.sendTypingIndicator.mock.invocationCallOrder[0]
    const llmOrder = h.generateReply.mock.invocationCallOrder[0]
    expect(typingOrder).toBeLessThan(llmOrder)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('still sends the reply when the indicator request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.sendTypingIndicator.mockRejectedValue(new Error('Meta API error: 400'))
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).toHaveBeenCalledTimes(1)
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', text: 'Hello!' }),
    )
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('typing indicator failed'),
      expect.any(Error),
    )
    warn.mockRestore()
  })

  it('still sends the reply when the WhatsApp credentials cannot be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.loadAccountMetaCredentials.mockRejectedValue(
      new Error('WhatsApp not configured for this account'),
    )
    await dispatchInboundToAiReply(ARGS)
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('skips the indicator when no inbound wamid is supplied', async () => {
    const { inboundMessageId: _omit, ...legacyArgs } = ARGS
    void _omit
    await dispatchInboundToAiReply(legacyArgs)
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(h.loadAccountMetaCredentials).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('skips the Meta indicator on MboWazap accounts (no wamid typing call there)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.loadTransport.mockResolvedValue({ provider: 'mbowazap' })
    await dispatchInboundToAiReply(ARGS)
    expect(h.loadAccountMetaCredentials).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalledWith(
      expect.stringContaining('typing indicator failed'),
      expect.anything(),
    )
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('does not fire when a gate short-circuits before the LLM', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ autoReplyEnabled: false }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(h.loadAccountMetaCredentials).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — handoff', () => {
  it('disables auto-reply, writes a summary, and does not send on handoff', async () => {
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.state.rpcCalls).toHaveLength(0)
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
    expect(h.state.updatePayload?.ai_handoff_summary).toContain(
      'AI agent handed off',
    )
    // No handoff target configured → conversation left unassigned.
    expect(h.state.updatePayload).not.toHaveProperty('assigned_agent_id')
  })

  it('routes to the configured handoff agent on handoff', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffAgentId: 'agent-7' }))
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.updatePayload).toMatchObject({
      ai_autoreply_disabled: true,
      assigned_agent_id: 'agent-7',
    })
    expect(h.dispatchConversationAssigned).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', agentId: 'agent-7' }),
    )
  })
})

describe('dispatchInboundToAiReply — allowance used up', () => {
  it('alerts the team and routes the customer to a person, leaving AI on', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffAgentId: 'agent-7' }))
    h.generateReply.mockRejectedValue(
      new AiError('used up', { code: 'quota_exceeded', status: 429 }),
    )
    await dispatchInboundToAiReply(ARGS)
    expect(h.notifyQuotaExceeded).toHaveBeenCalledWith(expect.anything(), {
      accountId: 'acct-1',
      conversationId: 'conv-1',
      contactId: 'contact-1',
    })
    expect(h.state.updatePayload).toEqual({ assigned_agent_id: 'agent-7' })
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('does not alert on other failures', async () => {
    h.generateReply.mockRejectedValue(new AiError('boom', { code: 'provider_error' }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.notifyQuotaExceeded).not.toHaveBeenCalled()
    expect(h.state.updatePayload).toBeNull()
  })
})

describe('dispatchInboundToAiReply — several messages in a row', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('answers once, from the run that saw the last message', async () => {
    const pending: ((text: string) => void)[] = []
    h.generateReply.mockImplementation(
      () => new Promise((resolve) => pending.push((text) => resolve({ text, handoff: false }))),
    )
    const first = dispatchInboundToAiReply(ARGS)
    await tick()
    const second = dispatchInboundToAiReply(ARGS)
    await tick()
    expect(pending).toHaveLength(2)
    pending[0]('to "Hi"')
    pending[1]('to "Hi" and "what does it cost?"')
    await Promise.all([first, second])
    expect(h.engineSendText.mock.calls.map(([m]) => m.text)).toEqual([
      'to "Hi" and "what does it cost?"',
    ])
    expect(h.state.rpcCalls).toHaveLength(1)
  })

  it('leaves it to the newer run when the older one is slower to start', async () => {
    let releaseOlder!: () => void
    h.buildConversationContext.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (releaseOlder = resolve))
      return [{ role: 'user', content: 'Hi' }]
    })
    let finishNewer!: (v: unknown) => void
    h.generateReply.mockImplementationOnce(() => new Promise((resolve) => (finishNewer = resolve)))
    const older = dispatchInboundToAiReply(ARGS)
    await tick()
    const newer = dispatchInboundToAiReply(ARGS)
    await tick()
    releaseOlder()
    await older
    finishNewer({ text: 'the one answer', handoff: false })
    await newer
    expect(h.engineSendText.mock.calls.map(([m]) => m.text)).toEqual(['the one answer'])
  })

  it('sends nothing once the customer wrote STOP', async () => {
    h.generateReply.mockImplementation(async () => {
      await abortInFlightAi('conv-1', 'customer_opted_out')
      return { text: 'Anything else?', handoff: false }
    })
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })
})
