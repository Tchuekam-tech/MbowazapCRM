import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

// decrypt is identity in tests so we don't depend on real ciphertext.
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => `plain:${v}`,
}))

import { loadAiConfig } from './config'

const ENV_KEYS = [
  'GEMINI_API_KEY',
  'GEMINI_API_KEY_2',
  'GEMINI_MODEL',
  'AI_SYSTEM_PROMPT',
  'AI_AUTO_REPLY_ENABLED',
  'AI_MANAGED_MONTHLY_LIMIT',
  'MBOWAZAP_DAVILA_ACCOUNT_IDS',
] as const

const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {}

beforeEach(() => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k]
    delete process.env[k]
  }
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
})

function dbReturning(row: Record<string, unknown> | null): SupabaseClient {
  const chain = {
    from: () => chain,
    select: () => chain,
    eq: () => chain,
    maybeSingle: () => Promise.resolve({ data: row, error: null }),
  }
  return chain as unknown as SupabaseClient
}

const ROW = {
  provider: 'openai',
  model: 'gpt-x',
  api_key: 'enc-key',
  system_prompt: null,
  is_active: false,
  auto_reply_enabled: false,
  auto_reply_max_per_conversation: 3,
  embeddings_api_key: null,
}

describe('loadAiConfig requireActive', () => {
  it('returns null for an inactive config by default', async () => {
    expect(await loadAiConfig(dbReturning(ROW), 'acct')).toBeNull()
  })

  it('returns the config when requireActive is false (Playground path)', async () => {
    const config = await loadAiConfig(dbReturning(ROW), 'acct', {
      requireActive: false,
    })
    expect(config).not.toBeNull()
    expect(config!.provider).toBe('openai')
    expect(config!.apiKey).toBe('plain:enc-key')
  })

  it('returns null when there is no row and no Gemini env key is set', async () => {
    expect(
      await loadAiConfig(dbReturning(null), 'acct', { requireActive: false }),
    ).toBeNull()
  })

  it('falls back to env Gemini keys for the platform owner without a DB row', async () => {
    process.env.MBOWAZAP_DAVILA_ACCOUNT_IDS = 'acct'
    process.env.GEMINI_API_KEY = 'AQ.key-1'
    process.env.GEMINI_API_KEY_2 = 'AQ.key-2'
    process.env.GEMINI_MODEL = 'gemini-2.5-flash'
    process.env.AI_AUTO_REPLY_ENABLED = 'true'

    const config = await loadAiConfig(dbReturning(null), 'acct')
    expect(config).not.toBeNull()
    expect(config!.provider).toBe('gemini')
    expect(config!.model).toBe('gemini-2.5-flash')
    expect(config!.apiKey).toBe('AQ.key-1,AQ.key-2')
    expect(config!.isActive).toBe(true)
    expect(config!.autoReplyEnabled).toBe(true)
  })
})

describe('loadAiConfig with the platform key', () => {
  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'platform-key'
    process.env.AI_SYSTEM_PROMPT = 'owner only'
    process.env.AI_AUTO_REPLY_ENABLED = 'true'
    process.env.AI_MANAGED_MONTHLY_LIMIT = '100'
  })
  const managed = { accountId: 'acct', monthlyLimit: 100 }

  it('serves an account without a key, keeping its own settings', async () => {
    const config = await loadAiConfig(
      dbReturning({ ...ROW, api_key: '', system_prompt: 'my shop', is_active: true }),
      'acct',
    )
    expect(config).toMatchObject({
      provider: 'gemini',
      apiKey: 'platform-key',
      systemPrompt: 'my shop',
      managed,
    })
  })

  it('does not auto-reply or borrow the owner prompt before setup', async () => {
    const config = await loadAiConfig(dbReturning(null), 'acct')
    expect(config).toMatchObject({
      systemPrompt: null,
      autoReplyEnabled: false,
      managed,
    })
  })

  it('leaves an account on its own key uncounted', async () => {
    const config = await loadAiConfig(dbReturning({ ...ROW, is_active: true }), 'acct')
    expect(config?.apiKey).toBe('plain:enc-key')
    expect(config?.managed).toBeUndefined()
  })

  it.each([undefined, '', '0', '-5', '1,000', '500 calls', 'Infinity'])(
    'never hands the key to other accounts when the limit is %j',
    async (limit) => {
      if (limit === undefined) delete process.env.AI_MANAGED_MONTHLY_LIMIT
      else process.env.AI_MANAGED_MONTHLY_LIMIT = limit
      process.env.MBOWAZAP_DAVILA_ACCOUNT_IDS = 'owner'
      const opts = { requireActive: false }
      expect(await loadAiConfig(dbReturning(null), 'acct', opts)).toBeNull()
      expect(
        await loadAiConfig(dbReturning({ ...ROW, api_key: null }), 'acct', opts),
      ).toBeNull()
      expect((await loadAiConfig(dbReturning(null), 'owner'))?.apiKey).toBe('platform-key')
    },
  )

  it('is off for a keyless row once the offer is withdrawn', async () => {
    delete process.env.AI_MANAGED_MONTHLY_LIMIT
    const row = { ...ROW, api_key: '', is_active: true }
    expect(await loadAiConfig(dbReturning(row), 'acct')).toBeNull()
  })
})
