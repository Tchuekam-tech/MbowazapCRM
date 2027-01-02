import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDb } from '@/lib/mbowazap/testing/fake-supabase';

const save = vi.hoisted(() => vi.fn());
const config = { agent_name: 'Jarvis', agent_role: 'AI', is_enabled: false, autonomy_mode: 'approval' };
vi.mock('@/lib/flows/admin-client', () => ({ hasServiceRoleKey: () => false, supabaseAdmin: vi.fn() }));
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: async () => null }));
vi.mock('./autonomous-engine', () => ({
  buildDeterministicProposals: () => [],
  loadJarvisConfig: async () => config,
  saveJarvisConfig: save,
}));
vi.mock('./ecosystem-analyzer', () => ({
  analyzeAccountEcosystem: async () => ({ healthScore: 90 }),
  buildDeterministicObservations: () => [],
}));
vi.mock('./knowledge-ingestor', () => ({
  compileCompanyProfileMarkdown: () => '',
  loadCompanyProfile: async () => ({}),
}));
vi.mock('./campaign-engine', () => ({
  checkWhatsAppSendReadiness: async () => ({ ready: true }),
  createJarvisCampaign: vi.fn(),
  listJarvisCampaigns: async () => [],
  processActiveJarvisCampaigns: async () => ({}),
  updateJarvisCampaign: vi.fn(),
}));

import { handleJarvisCommandMessage } from './jarvis-chat';

beforeEach(() => save.mockReset().mockResolvedValue({ ...config, is_enabled: true, autonomy_mode: 'autonomous' }));

const ask = (role: 'agent' | 'admin' | 'owner') =>
  handleJarvisCommandMessage(new FakeDb().client(), 'a1', 'u1', role, 'Enable Jarvis 24/7');

describe('turning on autonomous mode from the chat', () => {
  it('is refused, in so many words, to someone who cannot do it in Settings', async () => {
    const { assistantMessage } = await ask('agent');
    expect(save).not.toHaveBeenCalled();
    expect(assistantMessage.content).toContain('Only an admin');
  });

  it.each(['admin', 'owner'] as const)('works for an %s', async (role) => {
    await ask(role);
    expect(save).toHaveBeenCalledWith(expect.anything(), 'a1', 'u1', {
      is_enabled: true,
      autonomy_mode: 'autonomous',
    });
  });
});
