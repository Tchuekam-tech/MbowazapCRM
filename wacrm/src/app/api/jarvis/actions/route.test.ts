import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDb } from '@/lib/mbowazap/testing/fake-supabase';

const h = vi.hoisted(() => ({
  user: null as unknown,
  admin: null as unknown,
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ supabase: h.user, accountId: 'a1', userId: 'u1' }),
  toErrorResponse: (err: unknown) => new Response(String(err), { status: 500 }),
}));
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => h.admin }));
vi.mock('@/lib/jarvis/autonomous-engine', () => ({
  executeJarvisAction: async (_db: unknown, _account: string, action: unknown) => action,
}));

import { POST } from './route';

// Migration 058 lets signed-in users read jarvis_actions but not write it,
// so a decision written with their client would change nothing. Two copies
// of the row show which client did the writing.
function pendingAction() {
  const db = new FakeDb();
  db.seed('jarvis_actions', [
    { id: 'act1', account_id: 'a1', status: 'pending_approval', payload: {} },
  ]);
  return db;
}

let user: FakeDb;
let admin: FakeDb;

beforeEach(() => {
  user = pendingAction();
  admin = pendingAction();
  h.user = user.client();
  h.admin = admin.client();
});

const decide = (decision: 'approve' | 'reject') =>
  POST(
    new Request('http://localhost/api/jarvis/actions', {
      method: 'POST',
      body: JSON.stringify({ actionId: 'act1', decision }),
    }),
  );

describe('POST /api/jarvis/actions', () => {
  it.each([
    ['approve', 'approved'],
    ['reject', 'rejected'],
  ] as const)('records "%s" with the service role', async (decision, status) => {
    expect((await decide(decision)).status).toBe(200);
    expect(admin.rows('jarvis_actions')[0].status).toBe(status);
    expect(user.rows('jarvis_actions')[0].status).toBe('pending_approval');
  });

  it('refuses a second decision', async () => {
    await decide('reject');
    expect((await decide('approve')).status).toBe(409);
  });
});
