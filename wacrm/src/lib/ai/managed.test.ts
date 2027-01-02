import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { rpc, generateGemini } = vi.hoisted(() => ({
  rpc: vi.fn(),
  generateGemini: vi.fn(async () => ({ text: 'hi', usage: null })),
}))
vi.mock('./admin-client', () => ({ supabaseAdmin: () => ({ rpc }) }))
vi.mock('./providers/gemini', () => ({ generateGemini }))

import { generateReply } from './generate'
import { managedMonthlyLimit } from './managed'
import type { AiConfig } from './types'

const config: AiConfig = {
  provider: 'gemini',
  model: 'm',
  apiKey: 'k',
  systemPrompt: null,
  isActive: true,
  autoReplyEnabled: true,
  autoReplyMaxPerConversation: 3,
  handoffAgentId: null,
  embeddingsApiKey: null,
  managed: { accountId: 'acct', monthlyLimit: 5 },
}
const args = { config, systemPrompt: '', messages: [] }

describe('managed AI allowance', () => {
  beforeEach(() => {
    rpc.mockReset()
    generateGemini.mockClear()
  })
  afterEach(() => vi.unstubAllEnvs())

  it('is offered only with both a limit and a platform key', () => {
    vi.stubEnv('GEMINI_API_KEY', 'k')
    vi.stubEnv('GEMINI_API_KEY_2', '')
    vi.stubEnv('AI_MANAGED_MONTHLY_LIMIT', '')
    expect(managedMonthlyLimit()).toBeNull()
    vi.stubEnv('AI_MANAGED_MONTHLY_LIMIT', '500')
    expect(managedMonthlyLimit()).toBe(500)
    vi.stubEnv('GEMINI_API_KEY', '')
    expect(managedMonthlyLimit()).toBeNull()
  })

  it('counts a call against the account before making it', async () => {
    rpc.mockResolvedValue({ data: true, error: null })
    await generateReply(args)
    expect(rpc).toHaveBeenCalledWith('claim_managed_ai_call', {
      p_account_id: 'acct',
      p_limit: 5,
    })
    expect(generateGemini).toHaveBeenCalledOnce()
  })

  it.each([
    ['quota_exceeded', { data: false, error: null }],
    ['quota_unavailable', { data: null, error: { message: 'down' } }],
  ])('makes no call on %s', async (code, result) => {
    rpc.mockResolvedValue(result)
    await expect(generateReply(args)).rejects.toMatchObject({ code })
    expect(generateGemini).not.toHaveBeenCalled()
  })

  it('never counts an account on its own key', async () => {
    await generateReply({ ...args, config: { ...config, managed: undefined } })
    expect(rpc).not.toHaveBeenCalled()
  })
})
