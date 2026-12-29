import { describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() =>
  vi.fn<
    (name: string, args: Record<string, unknown>) => Promise<{ error: null }>
  >(async () => ({ error: null })),
);
vi.mock('./admin-client', () => ({ supabaseAdmin: () => ({ rpc }) }));

import { replaceSteps } from './steps-tree';

type Row = { id: string; parent_step_id: string | null; position: number };

const SAVED = '11111111-1111-4111-8111-111111111111';

async function save(steps: Parameters<typeof replaceSteps>[1]) {
  rpc.mockClear();
  expect(await replaceSteps('a1', steps)).toBeNull();
  return rpc.mock.calls[0][1].p_steps as Row[];
}

describe('replaceSteps', () => {
  it('keeps a saved step id, so a parked wait still finds its condition', async () => {
    const [condition, child] = await save([
      {
        id: SAVED,
        step_type: 'condition',
        step_config: {},
        branches: { yes: [{ step_type: 'wait', step_config: {} }], no: [] },
      },
    ]);
    expect(condition.id).toBe(SAVED);
    expect(child.parent_step_id).toBe(SAVED);
    expect(child.id).not.toBe(SAVED);
  });

  it('gives a fresh id to a repeated or malformed one', async () => {
    const rows = await save([
      { id: SAVED, step_type: 'wait', step_config: {} },
      { id: SAVED, step_type: 'wait', step_config: {} },
      { id: 'step-3', step_type: 'wait', step_config: {} },
    ]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(3);
    expect(rows[0].id).toBe(SAVED);
    expect(rows.map((r) => r.id)).not.toContain('step-3');
  });

  it('clears the steps through the same call when none are left', async () => {
    expect(await save([])).toEqual([]);
  });
});
