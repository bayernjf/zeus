import { describe, expect, it } from 'vitest';
import {
  TriggerError,
  TriggerService,
  parseCsv,
  secretEqual,
  validateTriggerConfig,
  type StartRunFn,
  type TriggerConfig,
  type TriggerDagDocument,
  type TriggerDagStore,
} from '../src/core/orchestrator/triggers.js';

/**
 * Ported from the source product's triggers.test.ts (229 lines, 23 cases).
 * Every case below maps to one there; the cases after "additions" are ours.
 */

function makeStore(initial: TriggerDagDocument[] = []) {
  const dags = new Map<string, TriggerDagDocument>();
  for (const dag of initial) dags.set(dag.dagId, { ...dag });
  // Seed empty dags so upsert() has a document to attach to — the real store
  // always holds the dag before a trigger is added.
  for (const dagId of ['g1', 'g2']) {
    if (!dags.has(dagId)) dags.set(dagId, { dagId, name: dagId });
  }
  const store: TriggerDagStore = {
    listDags: () => Promise.resolve([...dags.values()].map((dag) => ({ dagId: dag.dagId }))),
    getDag: (dagId) => Promise.resolve(dags.get(dagId) ?? null),
    saveDag: (dag) => {
      dags.set(dag.dagId, { ...dag });
      return Promise.resolve({ ok: true });
    },
  };
  return store;
}

async function makeService(initial: TriggerDagDocument[] = []) {
  const store = makeStore(initial);
  const calls: Array<{ dagId: string; opts: Parameters<StartRunFn>[1] }> = [];
  let counter = 0;
  const startRun: StartRunFn = (dag, opts) => {
    calls.push({ dagId: dag.dagId, opts });
    counter += 1;
    return Promise.resolve({ runId: `run-${String(counter)}` });
  };
  const service = new TriggerService({ store, startRun });
  await service.restore();
  return { service, calls, store };
}

const webhookTrigger: TriggerConfig = { id: 't1', type: 'webhook', webhookSecret: 's3cr3t' };
const cronTrigger: TriggerConfig = { id: 't2', type: 'cron', cron: '0 * * * *' };

function dagWith(triggers: TriggerConfig[]): TriggerDagDocument {
  return { dagId: 'g1', name: 'G', triggers };
}

describe('TriggerService', () => {
  it('registers, lists, and filters triggers by dag', async () => {
    const { service } = await makeService();
    await service.upsert('g1', webhookTrigger);
    await service.upsert('g1', cronTrigger);
    await service.upsert('g2', { id: 't3', type: 'event', eventSource: { kind: 'graph', id: 'g1' } });

    expect(service.list().map((trigger) => trigger.id).sort()).toEqual(['t1', 't2', 't3']);
    expect(service.listByGraph('g1').map((trigger) => trigger.id).sort()).toEqual(['t1', 't2']);
    expect(service.listByGraph('g2').map((trigger) => trigger.id)).toEqual(['t3']);
  });

  it('persists triggers into the dag document', async () => {
    const { store } = await makeService();
    const service = new TriggerService({ store, startRun: () => Promise.resolve({ runId: 'x' }) });
    await service.upsert('g1', webhookTrigger);
    expect((await store.getDag('g1'))?.triggers?.map((trigger) => trigger.id)).toEqual(['t1']);
  });

  it('restores the index from persisted dags on startup', async () => {
    const { service } = await makeService([dagWith([webhookTrigger, cronTrigger])]);
    expect(service.list().map((trigger) => trigger.id).sort()).toEqual(['t1', 't2']);
    expect(service.listByGraph('g1')).toHaveLength(2);
  });

  it('fires a trigger and passes an object payload as source input', async () => {
    const { service, calls } = await makeService([dagWith([webhookTrigger])]);
    const result = await service.fire('t1', { hello: 'world' });
    expect(result.runId).toBe('run-1');
    expect(calls[0]?.dagId).toBe('g1');
    expect(calls[0]?.opts.trigger).toBe('t1');
    expect(calls[0]?.opts.input).toBe(JSON.stringify({ hello: 'world' }));
  });

  it('fires with a string payload verbatim', async () => {
    const { service, calls } = await makeService([dagWith([cronTrigger])]);
    await service.fire('t2', 'raw text');
    expect(calls[0]?.opts.input).toBe('raw text');
  });

  it('validates the webhook secret and starts a run', async () => {
    const { service, calls } = await makeService([dagWith([webhookTrigger])]);
    const result = await service.fireWebhook('g1', 's3cr3t', 'payload');
    expect(result.runId).toBe('run-1');
    expect(calls[0]?.opts.input).toBe('payload');
  });

  it('rejects an invalid webhook secret with 401', async () => {
    const { service } = await makeService([dagWith([webhookTrigger])]);
    await expect(service.fireWebhook('g1', 'wrong', 'x')).rejects.toMatchObject({ status: 401 });
  });

  it('rejects a webhook for a dag with no matching trigger', async () => {
    const { service } = await makeService([dagWith([])]);
    await expect(service.fireWebhook('g1', 's3cr3t', 'x')).rejects.toBeInstanceOf(TriggerError);
  });

  it('rejects an empty webhook secret without starting a run', async () => {
    const { service, calls } = await makeService([dagWith([webhookTrigger])]);
    await expect(service.fireWebhook('g1', '', 'x')).rejects.toMatchObject({ status: 401 });
    await expect(service.fireWebhook('g1', '   ', 'x')).rejects.toMatchObject({ status: 401 });
    expect(calls).toHaveLength(0);
  });

  it('accepts a webhook timestamp inside the replay window', async () => {
    const { service } = await makeService([dagWith([webhookTrigger])]);
    const result = await service.fireWebhook('g1', 's3cr3t', 'x', Date.now());
    expect(result.runId).toBe('run-1');
  });

  it('rejects a stale webhook timestamp outside the 5-minute window', async () => {
    const { service, calls } = await makeService([dagWith([webhookTrigger])]);
    const stale = Date.now() - 6 * 60 * 1000;
    await expect(service.fireWebhook('g1', 's3cr3t', 'x', stale)).rejects.toMatchObject({ status: 401 });
    expect(calls).toHaveLength(0);
  });

  it('measures the replay window against the injected clock', async () => {
    const store = makeStore([dagWith([webhookTrigger])]);
    let clock = 1_000_000;
    const service = new TriggerService({ store, startRun: () => Promise.resolve({ runId: 'r' }), now: () => clock });
    await service.restore();
    const stamp = clock;
    clock += 4 * 60 * 1000;
    await expect(service.fireWebhook('g1', 's3cr3t', 'x', stamp)).resolves.toMatchObject({ runId: 'r' });
    clock += 2 * 60 * 1000;
    await expect(service.fireWebhook('g1', 's3cr3t', 'x', stamp)).rejects.toMatchObject({ status: 401 });
  });

  it('restore() skips a webhook trigger persisted with an empty secret', async () => {
    const emptySecret: TriggerConfig = { id: 'te', type: 'webhook', webhookSecret: '  ' };
    const { service } = await makeService([dagWith([emptySecret, cronTrigger])]);
    expect(service.list().map((trigger) => trigger.id)).toEqual(['t2']);
    expect(service.lastRestoreSkips.skippedEmptySecret).toBe(1);
  });

  it('removes a trigger and persists the change', async () => {
    const { service, store } = await makeService([dagWith([webhookTrigger, cronTrigger])]);
    await service.remove('g1', 't1');
    expect(service.listByGraph('g1').map((trigger) => trigger.id)).toEqual(['t2']);
    expect((await store.getDag('g1'))?.triggers?.map((trigger) => trigger.id)).toEqual(['t2']);
  });

  it('errors on an unknown trigger', async () => {
    const { service } = await makeService();
    await expect(service.fire('nope')).rejects.toBeInstanceOf(TriggerError);
  });
});

describe('TriggerService events', () => {
  it('fires a dag-completion event trigger subscribed to that dag', async () => {
    const { service, calls } = await makeService([
      dagWith([{ id: 'ev1', type: 'event', eventSource: { kind: 'graph', id: 'g1' } }]),
    ]);
    await service.onDagFinished('g1', 'done');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.opts.trigger).toBe('ev1');
  });

  it('does not fire on a non-success status', async () => {
    const { service, calls } = await makeService([
      dagWith([{ id: 'ev1', type: 'event', eventSource: { kind: 'graph', id: 'g1' } }]),
    ]);
    await service.onDagFinished('g1', 'failed');
    await service.onDagFinished('g1', 'halted');
    expect(calls).toHaveLength(0);
  });

  it("fires a subscriber dag's trigger when the source dag finishes", async () => {
    const { service, calls } = await makeService([
      {
        dagId: 'g2',
        name: 'G2',
        triggers: [{ id: 'ev2', type: 'event', eventSource: { kind: 'graph', id: 'g1' } }],
      },
    ]);
    await service.onDagFinished('g1', 'done');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.dagId).toBe('g2');
  });

  it('fires artifact event triggers by artifact id', async () => {
    const { service, calls } = await makeService([
      dagWith([{ id: 'ev3', type: 'event', eventSource: { kind: 'artifact', id: 'art-9' } }]),
    ]);
    await service.onArtifact('art-9');
    expect(calls).toHaveLength(1);
    await service.onArtifact('art-other');
    expect(calls).toHaveLength(1);
  });
});

describe('TriggerService batch', () => {
  it('starts one run per row in the batch config', async () => {
    const trigger: TriggerConfig = {
      id: 'b1',
      type: 'batch',
      batch: { source: 'rows', rows: [{ a: '1' }, { a: '2' }, { a: '3' }] },
    };
    const { service, calls } = await makeService([dagWith([trigger])]);
    const runIds = await service.fireBatch('b1');
    expect(runIds).toHaveLength(3);
    expect(calls).toHaveLength(3);
    expect(calls[0]?.opts.input).toBe(JSON.stringify({ a: '1' }));
  });

  it('uses an explicit payload array over the stored rows', async () => {
    const trigger: TriggerConfig = {
      id: 'b2',
      type: 'batch',
      batch: { source: 'rows', rows: [{ a: '1' }] },
    };
    const { service, calls } = await makeService([dagWith([trigger])]);
    const runIds = await service.fireBatch('b2', [{ x: '9' }, { x: '8' }]);
    expect(runIds).toHaveLength(2);
    expect(calls[0]?.opts.input).toBe(JSON.stringify({ x: '9' }));
  });

  it('reads rows from a CSV the caller hands it', async () => {
    const trigger: TriggerConfig = { id: 'b3', type: 'batch', batch: { source: 'csv', path: '/tmp/rows.csv' } };
    const store = makeStore([dagWith([trigger])]);
    const inputs: Array<string | undefined> = [];
    const service = new TriggerService({
      store,
      startRun: (_dag, opts) => {
        inputs.push(opts.input);
        return Promise.resolve({ runId: `r-${String(inputs.length)}` });
      },
      readCsvText: () => 'name,amount\nA,1\nB,2\n',
    });
    await service.restore();
    await service.fireBatch('b3');
    expect(inputs).toEqual([JSON.stringify({ name: 'A', amount: '1' }), JSON.stringify({ name: 'B', amount: '2' })]);
  });

  it('rejects firing a non-batch trigger as a batch', async () => {
    const { service } = await makeService([dagWith([webhookTrigger])]);
    await expect(service.fireBatch('t1')).rejects.toMatchObject({ status: 400 });
  });
});

describe('TriggerService nextRunMap', () => {
  it('maps only cron trigger ids to their next fire time', async () => {
    const { service } = await makeService([dagWith([cronTrigger, webhookTrigger])]);
    const map = service.nextRunMap('g1');
    expect(Object.keys(map).sort()).toEqual(['t2']);
    expect(typeof map['t2']).toBe('number');
    expect(map['t1']).toBeUndefined();
  });

  it('returns an empty map when there are no cron triggers', async () => {
    const { service } = await makeService([dagWith([webhookTrigger])]);
    expect(service.nextRunMap('g1')).toEqual({});
  });
});

describe('trigger additions beyond the source', () => {
  it('a disabled trigger is neither indexed nor firable', async () => {
    const disabled: TriggerConfig = { ...webhookTrigger, id: 'td', enabled: false };
    const { service, calls } = await makeService([dagWith([disabled])]);
    expect(service.list()).toHaveLength(0);
    expect(service.lastRestoreSkips.skippedDisabled).toBe(1);
    await expect(service.fire('td')).rejects.toBeInstanceOf(TriggerError);
    await expect(service.fireWebhook('g1', 's3cr3t', 'x')).rejects.toBeInstanceOf(TriggerError);
    expect(calls).toHaveLength(0);
  });

  it('upserting a disabled webhook removes it from the index', async () => {
    const { service } = await makeService([dagWith([webhookTrigger])]);
    expect(service.get('t1')).toBeDefined();
    await service.upsert('g1', { ...webhookTrigger, enabled: false });
    expect(service.get('t1')).toBeUndefined();
  });

  it('compares secrets in constant time over fixed-width digests', () => {
    expect(secretEqual('abc', 'abc')).toBe(true);
    expect(secretEqual('abc', 'abd')).toBe(false);
    expect(secretEqual('abc', 'abcd')).toBe(false);
    expect(secretEqual('', '')).toBe(true);
  });

  it('validates each trigger kind at creation time', () => {
    expect(validateTriggerConfig(null)).toEqual(['trigger: expected an object']);
    expect(validateTriggerConfig({ id: 'x', type: 'ship' })).toContain('trigger.type: expected one of manual / webhook / cron / event / batch');
    expect(validateTriggerConfig({ id: 'x', type: 'cron' })).toContain('trigger.cron: required for a cron trigger');
    expect(validateTriggerConfig({ id: 'x', type: 'cron', cron: 'not a cron' })).toContain(
      'trigger.cron: not a valid 5-field expression',
    );
    expect(validateTriggerConfig({ id: 'x', type: 'webhook', webhookSecret: '  ' })).toContain(
      'trigger.webhookSecret: required for a webhook trigger',
    );
    expect(validateTriggerConfig({ id: 'x', type: 'event' })).toContain('trigger.eventSource: required for an event trigger');
    expect(validateTriggerConfig({ id: 'x', type: 'batch' })).toContain('trigger.batch: required for a batch trigger');
    expect(validateTriggerConfig({ id: 'x', type: 'event', eventSource: { kind: 'graph', id: 'g' } })).toEqual([]);
  });

  it('parses CSV with a header row and trims cells', () => {
    expect(parseCsv('a, b\n1, 2\n\n3,4\n')).toEqual([
      { a: '1', b: '2' },
      { a: '3', b: '4' },
    ]);
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('only-header\n')).toEqual([]);
  });
});
