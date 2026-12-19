import { describe, expect, it } from 'vitest';
import {
  QueueFullError,
  QueueWaitCancelledError,
  QueueWaitTimeoutError,
  Semaphore,
} from '../src/core/orchestrator/semaphore.js';

/** Resolve the pending acquire callbacks one microtask at a time. */
async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('E1.5 semaphore', () => {
  it('hands out at most max leases and wakes the oldest waiter on release', async () => {
    const gate = new Semaphore(2);
    const a = await gate.acquire();
    const b = await gate.acquire();
    expect(gate.active).toBe(2);

    let thirdStarted = false;
    const third = gate.acquire().then(release => {
      thirdStarted = true;
      return release;
    });
    await settle();
    expect(thirdStarted).toBe(false);

    a();
    await settle();
    expect(thirdStarted).toBe(true);
    expect(gate.active).toBe(2);
    expect(gate.waiting).toBe(0);
    const c = await third;
    b();
    c();
    expect(gate.active).toBe(0);
  });

  it('serves waiters in FIFO order', async () => {
    const gate = new Semaphore(1);
    const order: string[] = [];
    const held = await gate.acquire();
    // Each waiter hands the slot straight on, so the order is the wake order.
    const waits = ['x', 'y', 'z'].map(name => gate.acquire().then(release => {
      order.push(name);
      release();
    }));
    held();
    await Promise.all(waits);
    expect(order).toEqual(['x', 'y', 'z']);
    expect(gate.active).toBe(0);
  });

  it('releasing the same slot twice does not free extra capacity', async () => {
    const gate = new Semaphore(1);
    const release = await gate.acquire();
    release();
    release();
    expect(gate.active).toBe(0);
    const again = await gate.acquire();
    expect(gate.active).toBe(1);
    again();
  });

  it('refuses immediately once the wait line is full', async () => {
    const gate = new Semaphore(1, 1);
    const held = await gate.acquire();
    const queued = gate.acquire();
    await expect(gate.acquire()).rejects.toBeInstanceOf(QueueFullError);
    await expect(gate.acquire()).rejects.toThrow(/concurrency limit 1 reached with 1 queued/);

    // the queued waiter is unaffected by a refusal and still gets its slot
    held();
    const release = await queued;
    expect(gate.active).toBe(1);
    release();
  });

  it('rejects a nonsensical capacity instead of silently allowing everything', () => {
    expect(() => new Semaphore(0)).toThrow(/whole max/);
    expect(() => new Semaphore(1.5)).toThrow(/whole max/);
    expect(() => new Semaphore(-1)).toThrow(/whole max/);
  });

  it('rejects a queue limit it cannot honour, instead of turning the line unbounded', () => {
    // `waiters.length >= NaN` is never true, so an unchecked NaN silently makes
    // the queue unlimited — the opposite of what the caller asked for.
    expect(() => new Semaphore(1, Number.NaN)).toThrow(/queue limit/);
    expect(() => new Semaphore(1, -1)).toThrow(/queue limit/);
    expect(() => new Semaphore(1, 1.5)).toThrow(/queue limit/);
    // 0 waiters (refuse as soon as the gate is busy) and Infinity stay valid
    expect(() => new Semaphore(1, 0)).not.toThrow();
    expect(() => new Semaphore(1, Number.POSITIVE_INFINITY)).not.toThrow();
  });

  it('cancels a queued waiter on abort and skips it when handing over a slot', async () => {
    const gate = new Semaphore(1);
    const held = await gate.acquire();
    const first = new AbortController();
    const second = new AbortController();
    const w1 = gate.acquire({ signal: first.signal });
    const w2 = gate.acquire({ signal: second.signal });
    await settle();
    expect(gate.waiting).toBe(2);

    first.abort();
    await expect(w1).rejects.toBeInstanceOf(QueueWaitCancelledError);
    expect(gate.waiting).toBe(1);

    // the cancelled waiter must not consume the freed slot
    held();
    const release2 = await w2;
    expect(gate.active).toBe(1);
    expect(gate.waiting).toBe(0);
    release2();
    expect(gate.active).toBe(0);
  });

  it('rejects a queued waiter after the wait timeout and removes it from the line', async () => {
    const gate = new Semaphore(1);
    const held = await gate.acquire();
    const timed = gate.acquire({ timeoutMs: 10 });
    await expect(timed).rejects.toBeInstanceOf(QueueWaitTimeoutError);
    expect(gate.waiting).toBe(0);

    held();
    const next = await gate.acquire();
    expect(gate.active).toBe(1);
    next();
    expect(gate.active).toBe(0);
  });

  it('refuses immediately when the abort signal is already aborted, without joining the line', async () => {
    const gate = new Semaphore(1);
    const held = await gate.acquire();
    await expect(gate.acquire({ signal: AbortSignal.abort() })).rejects.toBeInstanceOf(
      QueueWaitCancelledError,
    );
    expect(gate.waiting).toBe(0);

    const queued = gate.acquire();
    held();
    const release = await queued;
    expect(gate.active).toBe(1);
    release();
  });

  it('treats abort and timeout after the lease was granted as a no-op', async () => {
    const gate = new Semaphore(1);
    const controller = new AbortController();
    const release = await gate.acquire({ signal: controller.signal, timeoutMs: 10 });
    controller.abort();
    await new Promise(resolve => setTimeout(resolve, 30));
    // still holding the single lease: no late rejection freed it
    expect(gate.active).toBe(1);
    release();
    expect(gate.active).toBe(0);
  });
});
