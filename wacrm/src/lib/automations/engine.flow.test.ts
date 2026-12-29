// Ordering of a run across waits, branches, failures and edits.

import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
}));

/** Just enough of the query builder, filtering rows for real. */
vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    rpc: async () => ({ error: null }),
    from(table: string) {
      const rows = () => (h.tables[table] ??= []);
      const filters: ((r: Row) => boolean)[] = [];
      let op: 'select' | 'insert' | 'update' = 'select';
      let payload: Row = {};
      const matching = () => rows().filter((r) => filters.every((f) => f(r)));
      const run = () => {
        if (op === 'insert') {
          const row = { id: `${table}-${rows().length + 1}`, ...payload };
          rows().push(row);
          return { data: row, error: null };
        }
        if (op === 'update') {
          matching().forEach((r) => Object.assign(r, payload));
          return { data: null, error: null };
        }
        return { data: matching(), error: null };
      };
      const one = async () => {
        const { data, error } = run();
        return { data: Array.isArray(data) ? (data[0] ?? null) : data, error };
      };
      const b: Record<string, unknown> = {
        select: () => b,
        insert: (p: Row) => ((op = 'insert'), (payload = p), b),
        update: (p: Row) => ((op = 'update'), (payload = p), b),
        eq: (col: string, v: unknown) =>
          col.includes('.') ? b : (filters.push((r) => r[col] === v), b),
        is: (col: string, v: unknown) => (filters.push((r) => r[col] === v), b),
        gte: (col: string, v: number) =>
          (filters.push((r) => (r[col] as number) >= v), b),
        order: () => b,
        limit: () => b,
        single: one,
        maybeSingle: one,
        then: (ok: (v: unknown) => unknown, fail?: (e: unknown) => unknown) =>
          Promise.resolve(run()).then(ok, fail),
      };
      return b;
    },
  }),
}));

vi.mock('./meta-send', () => ({
  engineSendText: vi.fn(async () => ({ whatsapp_message_id: 'm1' })),
  engineSendTemplate: vi.fn(async () => ({ whatsapp_message_id: 'm1' })),
  engineSendInteractive: vi.fn(async () => ({ whatsapp_message_id: 'm1' })),
}));

vi.mock('@/lib/webhooks/ssrf', () => ({ isDeliverableUrl: async () => true }));

import { resumePendingExecution, runAutomationsForTrigger } from './engine';
import { engineSendText } from './meta-send';

function step(
  id: string,
  position: number,
  type: string,
  config: Row,
  parent: string | null = null,
  branch: 'yes' | 'no' | null = null,
): Row {
  return {
    id,
    automation_id: 'a1',
    parent_step_id: parent,
    branch,
    step_type: type,
    step_config: config,
    position,
  };
}

const say = (id: string, position: number, parent?: string, branch?: 'yes' | 'no') =>
  step(id, position, 'send_message', { text: id }, parent ?? null, branch ?? null);

/** Every message text sent so far, in order. */
const sent = () =>
  vi.mocked(engineSendText).mock.calls.map(([args]) => args.text);

const log = () => h.tables.automation_logs[0];
const pendingRows = () => h.tables.automation_pending_executions ?? [];

function seed(steps: Row[]) {
  h.tables = {
    contacts: [{ id: 'c1', account_id: 'acc' }],
    conversations: [{ id: 'conv', account_id: 'acc', contact_id: 'c1' }],
    automations: [
      {
        id: 'a1',
        account_id: 'acc',
        user_id: 'u1',
        is_active: true,
        trigger_type: 'new_message_received',
        trigger_config: {},
      },
    ],
    automation_steps: steps,
  };
}

const trigger = (context: Record<string, unknown> = {}) =>
  runAutomationsForTrigger({
    accountId: 'acc',
    triggerType: 'new_message_received',
    contactId: 'c1',
    context: { message_text: 'yes please', ...context },
  });

const resume = () => {
  const row = pendingRows().find((r) => r.status === 'pending')!;
  return resumePendingExecution(
    row as unknown as Parameters<typeof resumePendingExecution>[0],
  );
};

const condition = (id: string, position: number, parent?: string) =>
  step(
    id,
    position,
    'condition',
    { subject: 'message_content', value: 'yes' },
    parent ?? null,
    parent ? 'yes' : null,
  );

const wait = (id: string, position: number, parent: string) =>
  step(id, position, 'wait', { amount: 1, unit: 'days' }, parent, 'yes');

beforeEach(() => {
  vi.mocked(engineSendText).mockClear();
  h.tables = {};
});

describe('a wait inside a branch', () => {
  const steps = () => [
    condition('if', 0),
    say('after', 1),
    say('before-wait', 0, 'if', 'yes'),
    wait('pause', 1, 'if'),
    say('after-wait', 2, 'if', 'yes'),
  ];

  it('holds back the steps after the condition until the branch finishes', async () => {
    seed(steps());
    await trigger();

    expect(sent()).toEqual(['before-wait']);
    expect(log().status).toBe('partial');

    await resume();

    expect(sent()).toEqual(['before-wait', 'after-wait', 'after']);
    expect(log().status).toBe('success');
    expect(pendingRows()[0].status).toBe('done');
  });

  it('carries the position through nested conditions', async () => {
    seed([
      condition('outer', 0),
      say('last', 1),
      condition('inner', 0, 'outer'),
      say('outer-tail', 1, 'outer', 'yes'),
      wait('pause', 0, 'inner'),
      say('deep', 1, 'inner', 'yes'),
    ]);
    await trigger();
    expect(sent()).toEqual([]);

    await resume();
    expect(sent()).toEqual(['deep', 'outer-tail', 'last']);
  });

  it('does nothing on resume once the automation is turned off', async () => {
    seed(steps());
    await trigger();
    h.tables.automations[0].is_active = false;

    await resume();

    expect(sent()).toEqual(['before-wait']);
    expect(log().error_message).toMatch(/turned off/);
    expect(pendingRows()[0].status).toBe('failed');
  });

  it('does not run the top-level steps when its condition was deleted', async () => {
    seed(steps());
    await trigger();
    // What ON DELETE SET NULL leaves behind.
    pendingRows()[0].parent_step_id = null;

    await resume();

    expect(sent()).toEqual(['before-wait']);
    expect(log().error_message).toMatch(/removed/);
  });
});

it('a failed step in a branch fails the run and stops what follows', async () => {
  seed([
    condition('if', 0),
    say('after', 1),
    // No text: send_message refuses it.
    step('bad', 0, 'send_message', { text: ' ' }, 'if', 'yes'),
  ]);

  await trigger();

  expect(sent()).toEqual([]);
  expect(log().status).toBe('failed');
});

it('ignores a resume point supplied by the caller', async () => {
  seed([step('pause', 0, 'wait', { amount: 1, unit: 'days' })]);

  await trigger({
    resume_after: [{ parent_step_id: null, branch: null, position: 0 }],
  });

  expect(pendingRows()[0].context).not.toHaveProperty('resume_after');
});

it('escapes customer text placed into a JSON webhook body', async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetchSpy);
  seed([
    step('hook', 0, 'send_webhook', {
      url: 'https://example.com/hook',
      body_template: '{"text":"{{message.text}}"}',
    }),
  ]);

  const hostile = 'hi", "admin": true, "x": "';
  await trigger({ message_text: hostile });

  const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
  expect(body).toEqual({ text: hostile });
  vi.unstubAllGlobals();
});
