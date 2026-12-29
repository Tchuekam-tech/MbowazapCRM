import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  role: 'viewer',
  tick: vi.fn(async () => ({})),
}));

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => ({ supabase: {}, accountId: 'a1', role: h.role }),
  requireRole: async () => ({}),
  toErrorResponse: (err: unknown) => new Response(String(err), { status: 500 }),
}));
vi.mock('@/lib/flows/admin-client', () => ({
  hasServiceRoleKey: () => false,
  supabaseAdmin: () => ({}),
}));
vi.mock('@/lib/jarvis/campaign-engine', () => ({
  processActiveJarvisCampaigns: h.tick,
  listJarvisCampaigns: async () => [],
  checkWhatsAppSendReadiness: vi.fn(),
  createJarvisCampaign: vi.fn(),
  updateJarvisCampaign: vi.fn(),
}));

import { GET } from './route';

const poll = () =>
  GET(new NextRequest('http://localhost/api/jarvis/campaigns?tick=1'));

beforeEach(() => h.tick.mockClear());

describe('GET /api/jarvis/campaigns?tick=1', () => {
  it('lets a viewer read without sending anything', async () => {
    h.role = 'viewer';
    expect((await poll()).status).toBe(200);
    expect(h.tick).not.toHaveBeenCalled();
  });

  it('advances due campaigns for someone who may send', async () => {
    h.role = 'agent';
    expect((await poll()).status).toBe(200);
    expect(h.tick).toHaveBeenCalledTimes(1);
  });
});
