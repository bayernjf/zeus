import { describe, expect, it } from 'vitest';
import type { LookupAddress } from 'node:dns';
import type { LookupFunction } from 'node:net';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import {
  createGuardedLookup,
  createOutboundDispatcher,
  guardedFetch,
  refusedReasonForResolved,
  type ResolveAll,
} from '../src/util/outbound-dns.js';

function addr(address: string): LookupAddress {
  return { address, family: address.includes(':') ? 6 : 4 };
}

function resolverFor(addresses: LookupAddress[]): ResolveAll {
  return async () => addresses;
}

function runLookup(
  lookup: LookupFunction,
  host: string,
): Promise<{ address: string; family: number }> {
  return new Promise((resolve, reject) => {
    lookup(host, {}, (err, address, family) => {
      if (err) return reject(err);
      const resolved = typeof address === 'string' ? address : (address[0]?.address ?? '');
      resolve({ address: resolved, family: family ?? 0 });
    });
  });
}

/** Invoke the lookup the way net.connect does under autoSelectFamily (all:true). */
function runLookupAll(lookup: LookupFunction, host: string): Promise<LookupAddress[]> {
  return new Promise((resolve, reject) => {
    lookup(host, { all: true }, (err, address) => {
      if (err) return reject(err);
      if (typeof address === 'string') {
        return reject(new Error('expected LookupAddress[] but got a scalar address'));
      }
      resolve(address);
    });
  });
}

describe('refusedReasonForResolved', () => {
  it('reports no reason when every address is public', () => {
    expect(
      refusedReasonForResolved('example.com', [addr('93.184.216.34')], []),
    ).toBeUndefined();
  });

  it('refuses an empty result set', () => {
    expect(refusedReasonForResolved('example.com', [], [])).toMatch(/no addresses/);
  });

  it('refuses when any resolved address is private', () => {
    const reason = refusedReasonForResolved(
      'example.com',
      [addr('93.184.216.34'), addr('10.0.0.1')],
      [],
    );
    expect(reason).toContain('RFC1918');
  });

  it('skips the check for an allowlisted host', () => {
    expect(
      refusedReasonForResolved(
        'internal.example',
        [addr('10.0.0.1')],
        ['internal.example'],
      ),
    ).toBeUndefined();
  });
});

describe('createGuardedLookup', () => {
  it('pins a public IPv4 address', async () => {
    const lookup = createGuardedLookup({
      resolveAll: resolverFor([addr('93.184.216.34')]),
    });
    await expect(runLookup(lookup, 'example.com')).resolves.toEqual({
      address: '93.184.216.34',
      family: 4,
    });
  });

  it('refuses a host that resolves to a private network', async () => {
    const lookup = createGuardedLookup({
      resolveAll: resolverFor([addr('10.1.2.3')]),
    });
    await expect(runLookup(lookup, 'evil.example')).rejects.toThrow(/RFC1918/);
  });

  it('refuses a host that resolves to the cloud metadata address', async () => {
    const lookup = createGuardedLookup({
      resolveAll: resolverFor([addr('169.254.169.254')]),
    });
    await expect(runLookup(lookup, 'evil.example')).rejects.toThrow(/link-local/);
  });

  it('refuses a mixed result that contains a private address (fail-closed)', async () => {
    const lookup = createGuardedLookup({
      resolveAll: resolverFor([addr('93.184.216.34'), addr('10.0.0.1')]),
    });
    await expect(runLookup(lookup, 'evil.example')).rejects.toThrow(/RFC1918/);
  });

  it('refuses an IPv6 unique-local address', async () => {
    const lookup = createGuardedLookup({
      resolveAll: resolverFor([addr('fd00::1')]),
    });
    await expect(runLookup(lookup, 'evil.example')).rejects.toThrow(/unique-local/);
  });

  it('pins a public IPv6 address', async () => {
    const lookup = createGuardedLookup({
      resolveAll: resolverFor([addr('2606:4700::4700')]),
    });
    await expect(runLookup(lookup, 'example.com')).resolves.toEqual({
      address: '2606:4700::4700',
      family: 6,
    });
  });

  it('keeps loopback reachable (local-first)', async () => {
    const lookup = createGuardedLookup({
      resolveAll: resolverFor([addr('127.0.0.1')]),
    });
    await expect(runLookup(lookup, 'localhost')).resolves.toEqual({
      address: '127.0.0.1',
      family: 4,
    });
  });

  it('returns an escape-hatch host unchanged even when it resolves private', async () => {
    const lookup = createGuardedLookup({
      resolveAll: resolverFor([addr('10.5.6.7')]),
      allowHosts: ['internal.example'],
    });
    await expect(runLookup(lookup, 'internal.example')).resolves.toEqual({
      address: '10.5.6.7',
      family: 4,
    });
  });

  it('refuses when resolution returns no addresses', async () => {
    const lookup = createGuardedLookup({ resolveAll: resolverFor([]) });
    await expect(runLookup(lookup, 'empty.example')).rejects.toThrow(/no addresses/);
  });

  it('propagates a resolver failure', async () => {
    const lookup = createGuardedLookup({
      resolveAll: async () => {
        throw new Error('dns unavailable');
      },
    });
    await expect(runLookup(lookup, 'example.com')).rejects.toThrow('dns unavailable');
  });

  it('returns the full address array when called with all:true', async () => {
    const lookup = createGuardedLookup({
      resolveAll: resolverFor([addr('93.184.216.34'), addr('2606:2800::1')]),
    });
    await expect(runLookupAll(lookup, 'example.com')).resolves.toEqual([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800::1', family: 6 },
    ]);
  });

  it('returns the full array for an allowlisted host under all:true', async () => {
    const lookup = createGuardedLookup({
      resolveAll: resolverFor([addr('10.5.6.7'), addr('10.5.6.8')]),
      allowHosts: ['internal.example'],
    });
    await expect(runLookupAll(lookup, 'internal.example')).resolves.toEqual([
      { address: '10.5.6.7', family: 4 },
      { address: '10.5.6.8', family: 4 },
    ]);
  });

  it('fails closed under all:true when any resolved address is private', async () => {
    const lookup = createGuardedLookup({
      resolveAll: resolverFor([addr('93.184.216.34'), addr('10.0.0.1')]),
    });
    await expect(runLookupAll(lookup, 'evil.example')).rejects.toThrow(/RFC1918/);
  });
});

describe('redirect-hop guard', () => {
  it('refuses a dispatch to a blocked IP literal before any lookup or connect (302 hop)', () => {
    const dispatcher = createOutboundDispatcher();
    expect(() =>
      dispatcher.dispatch(
        { origin: 'http://169.254.169.254', path: '/latest/meta-data', method: 'GET' },
        {},
      ),
    ).toThrow(/non-public address \(link-local/);
  });

  it('refuses a dispatch to a blocked RFC1918 literal', () => {
    const dispatcher = createOutboundDispatcher();
    expect(() =>
      dispatcher.dispatch(
        { origin: 'http://10.0.0.5', path: '/', method: 'GET' },
        {},
      ),
    ).toThrow(/non-public address \(RFC1918/);
  });

  it('still dispatches a loopback literal (local-first deviation)', async () => {
    const dispatcher = createOutboundDispatcher();
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const statusCode = await new Promise<number>((resolveDispatch, rejectDispatch) => {
        dispatcher.dispatch(
          { origin: `http://127.0.0.1:${port}`, path: '/healthz', method: 'GET' },
          {
            onConnect: () => {},
            onError: rejectDispatch,
            onHeaders: code => {
              resolveDispatch(code);
              return true;
            },
            onData: () => true,
            onComplete: () => {},
          },
        );
      });
      expect(statusCode).toBe(200);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('blocks following a 302 Location that names the metadata IP literal', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/go') {
        res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      // The abort is a test-time bound for the unguarded path: with the guard
      // the second hop never opens a socket and the promise rejects at once.
      await expect(
        fetch(`http://127.0.0.1:${port}/go`, {
          dispatcher: createOutboundDispatcher(),
          signal: AbortSignal.timeout(3000),
        } as RequestInit),
      ).rejects.toMatchObject({
        name: 'TypeError',
        cause: expect.objectContaining({ message: expect.stringMatching(/non-public address \(link-local/) }),
      });
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('still follows a redirect whose hop stays on an allowed loopback target', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/go') {
        res.writeHead(302, { location: `/landed` });
        res.end();
        return;
      }
      if (req.url === '/landed') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ok');
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/go`, {
        dispatcher: createOutboundDispatcher(),
      } as RequestInit);
      expect(res.status).toBe(200);
      expect(res.url).toBe(`http://127.0.0.1:${port}/landed`);
      expect(await res.text()).toBe('ok');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('runs a redirect-hop hostname through the guarded lookup as well', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/go') {
        res.writeHead(302, { location: `http://redirected.evil.test:${port}/x` });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const dispatcher = createOutboundDispatcher({
        resolveAll: resolverFor([addr('10.0.0.5')]),
      });
      await expect(
        fetch(`http://127.0.0.1:${port}/go`, {
          dispatcher,
          signal: AbortSignal.timeout(3000),
        } as RequestInit),
      ).rejects.toMatchObject({
        name: 'TypeError',
        cause: expect.objectContaining({ message: expect.stringMatching(/RFC1918|outbound host refused/) }),
      });
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});

describe('guarded dispatcher (loopback integration)', () => {
  it('still reaches a loopback service through the guarded lookup', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`, {
        dispatcher: createOutboundDispatcher(),
      } as RequestInit);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('ok');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  // Regression: Node 22 enables autoSelectFamily, so net.connect calls a custom
  // lookup with options.all=true and expects a LookupAddress[] back. A hostname
  // (unlike an IP literal, which skips lookup entirely) must therefore resolve
  // through the array contract — returning the scalar form makes undici read
  // address=undefined and fail with ERR_INVALID_IP_ADDRESS. Caught by the Docker
  // acceptance run against a host.docker.internal mock agent (2026-10-04).
  it('connects to a hostname under the all:true lookup contract', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const dispatcher = createOutboundDispatcher({
        resolveAll: resolverFor([addr('127.0.0.1')]),
      });
      const res = await fetch(`http://guarded-host.test:${port}/healthz`, {
        dispatcher,
      } as RequestInit);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('ok');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});

async function loopbackPeer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer(handler);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

describe('guardedFetch (public entry, loopback integration)', () => {
  // The cases above hand a guarded dispatcher to the global fetch directly.
  // These call guardedFetch itself — the function every outbound face imports —
  // so a rewrite that drops the dispatcher or the caller's init fails here
  // instead of inside a consumer. It is also the case that goes red when the
  // runtime's fetch and the installed undici disagree on the dispatcher
  // contract (Node 26 with undici 6), which no 22.x-only matrix can see.
  it('completes a request to a loopback service', async () => {
    const peer = await loopbackPeer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
    try {
      const res = await guardedFetch(`${peer.url}/healthz`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('ok');
    } finally {
      await peer.close();
    }
  });

  it('passes the caller init through unchanged (method, headers, body)', async () => {
    const seen: Array<{ method: string | undefined; probe: string | undefined; body: string }> = [];
    const peer = await loopbackPeer((req, res) => {
      let body = '';
      req.on('data', chunk => (body += chunk));
      req.on('end', () => {
        seen.push({ method: req.method, probe: req.headers['x-zeus-probe'] as string | undefined, body });
        res.writeHead(204);
        res.end();
      });
    });
    try {
      const res = await guardedFetch(`${peer.url}/report`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-zeus-probe': 'guarded' },
        body: JSON.stringify({ attempt: 1 }),
      });
      expect(res.status).toBe(204);
      expect(seen).toEqual([{ method: 'POST', probe: 'guarded', body: '{"attempt":1}' }]);
    } finally {
      await peer.close();
    }
  });

  it('refuses a link-local literal before any connection opens', async () => {
    await expect(guardedFetch('http://169.254.169.254/latest/meta-data/')).rejects.toMatchObject({
      name: 'TypeError',
      cause: expect.objectContaining({ message: expect.stringMatching(/non-public address \(link-local/) }),
    });
  });
});
