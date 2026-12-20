import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { KbServerClient } from '../../src/kb';
import { FakeKbServer, FAKE_KB_TOKEN } from '../../src/testing';

const client = new KbServerClient();

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

/** `/api/me` against a local fake of the org server. Kotlin: `KbServerClientTest`. */
describe('KbServerClient', () => {
  it('lists the knowledge bases a valid token can read', async () => {
    const server = await FakeKbServer.start();
    try {
      const res = await client.me(server.url, FAKE_KB_TOKEN);
      expect(res.kind).toBe('ok');
      if (res.kind !== 'ok') return;
      expect(res.value.email).toBe('alice@example.org');
      expect(res.value.kbs.map((k) => k.slug)).toEqual(['hall', 'research-commons']);
      expect(res.value.kbs[1]?.role).toBe('contributor');
      expect(res.value.version).toBe('2.0.0');
      expect(res.value.readOnly).toBe(false);
      expect(server.requests).toEqual([`/api/me Bearer ${FAKE_KB_TOKEN}`]);
    } finally {
      await server.close();
    }
  });

  it('turns a revoked or expired token into a rejection that names the remedy', async () => {
    const server = await FakeKbServer.start();
    try {
      const res = await client.me(server.url, 'acadus_pat_ffffffffffff_revoked');
      expect(res.kind).toBe('rejected');
      if (res.kind !== 'rejected') return;
      expect(res.message).toContain('expired or been revoked');
      expect(res.message).toContain('My tokens');
      expect(res.message).not.toContain('ffffffffffff');
    } finally {
      await server.close();
    }
  });

  it('reports a server that is not listening as unreachable, without the token', async () => {
    const port = await freePort();
    const res = await client.me(`http://127.0.0.1:${port}`, FAKE_KB_TOKEN);
    expect(res.kind).toBe('unreachable');
    if (res.kind !== 'unreachable') return;
    expect(res.message.startsWith(`Could not reach http://127.0.0.1:${port}`)).toBe(true);
    expect(res.message).not.toContain(FAKE_KB_TOKEN);
  });

  it('does not follow a redirect, so the token stays with the server', async () => {
    const elsewhere = await FakeKbServer.start();
    const server = await FakeKbServer.start();
    try {
      server.redirectTo = `${elsewhere.url}/api/me`;
      const res = await client.me(server.url, FAKE_KB_TOKEN);
      expect(res.kind).toBe('failed');
      if (res.kind === 'failed') {
        expect(res.status).toBe(302);
        expect(res.message).toContain('redirected the request (HTTP 302)');
      }
      expect(elsewhere.requests).toEqual([]);
    } finally {
      await server.close();
      await elsewhere.close();
    }
  });

  it('says so when the answer is not an acadus-kb server', async () => {
    const server = await FakeKbServer.start();
    try {
      server.body = '<html>hello</html>';
      const html = await client.me(server.url, FAKE_KB_TOKEN);
      expect(html.kind === 'failed' && html.message).toContain('not like an acadus-kb server');

      server.body = '{"hello": "world"}';
      const noAccount = await client.me(server.url, FAKE_KB_TOKEN);
      expect(noAccount.kind === 'failed' && noAccount.message).toContain('no account in /api/me');

      server.body = '{"email": 5}';
      const wrongKind = await client.me(server.url, FAKE_KB_TOKEN);
      expect(wrongKind.kind === 'failed' && wrongKind.message).toMatch(
        /not like an acadus-kb server\.$/,
      );

      server.body = '[1, 2]';
      expect((await client.me(server.url, FAKE_KB_TOKEN)).kind).toBe('failed');
    } finally {
      await server.close();
    }
  });

  it('reads an answer with missing optional parts', async () => {
    const server = await FakeKbServer.start();
    try {
      server.body =
        '{"email": "a@b.test", "kbs": [{"slug": "x"}, {"slug": ""}, {"slug": "y", "name": "Why"}]}';
      const res = await client.me(server.url, FAKE_KB_TOKEN);
      expect(res.kind).toBe('ok');
      if (res.kind !== 'ok') return;
      expect(res.value.kbs).toEqual([
        { slug: 'x', name: 'x', kind: '', role: '' },
        { slug: 'y', name: 'Why', kind: '', role: '' },
      ]);
      expect(res.value.admin).toBe(false);
      expect(res.value.version).toBeUndefined();
    } finally {
      await server.close();
    }
  });

  it('refuses plain http to a remote host before anything is sent', async () => {
    const res = await client.me('http://kb.example.org', FAKE_KB_TOKEN);
    expect(res.kind === 'failed' && res.message).toContain('plain http');
    expect(res.kind === 'failed' && res.status).toBe(0);
    const bad = await client.me('nonsense', FAKE_KB_TOKEN);
    expect(bad.kind === 'failed' && bad.message).toContain('http or https URL');
  });

  it('rejects a blank token locally', async () => {
    const server = await FakeKbServer.start();
    try {
      expect((await client.me(server.url, ' ')).kind).toBe('rejected');
      expect(server.requests).toEqual([]);
    } finally {
      await server.close();
    }
  });

  it('includes the error field of other answers, cut to 200 characters', async () => {
    let status = 500;
    let body = '{"error": "boom"}';
    const stub = new KbServerClient({
      fetch: () => Promise.resolve(new Response(body, { status })),
    });
    const server = 'https://kb.example.org';
    const first = await stub.me(server, 'tok');
    expect(first.kind === 'failed' && first.message).toBe(
      'https://kb.example.org answered HTTP 500: boom.',
    );
    body = '<html>';
    status = 503;
    const second = await stub.me(server, 'tok');
    expect(second.kind === 'failed' && second.message).toBe(
      'https://kb.example.org answered HTTP 503.',
    );
    body = JSON.stringify({ error: 'x'.repeat(500) });
    status = 400;
    const third = await stub.me(server, 'tok');
    expect(third.kind === 'failed' && third.message).toBe(
      `https://kb.example.org answered HTTP 400: ${'x'.repeat(200)}.`,
    );
  });

  it('names the exception of a network failure and never the token', async () => {
    const stub = new KbServerClient({
      fetch: () =>
        Promise.reject(
          Object.assign(new TypeError('fetch failed'), {
            cause: Object.assign(new Error('getaddrinfo ENOTFOUND kb.example.org'), {
              code: 'ENOTFOUND',
            }),
          }),
        ),
    });
    const res = await stub.me('https://kb.example.org', 'secret-token');
    expect(res.kind === 'unreachable' && res.message).toBe(
      'Could not reach https://kb.example.org: ENOTFOUND: getaddrinfo ENOTFOUND kb.example.org',
    );
  });

  it('gives up after its time limit', async () => {
    const stub = new KbServerClient({
      timeoutMs: 50,
      fetch: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    });
    const res = await stub.me('https://kb.example.org', 'tok');
    expect(res.kind).toBe('unreachable');
    expect(res.kind === 'unreachable' && res.message).toContain(
      'Could not reach https://kb.example.org',
    );
  });

  it('sends the bearer token and asks for JSON without following redirects', async () => {
    let seen: { url: string; init: RequestInit | undefined } | undefined;
    const stub = new KbServerClient({
      fetch: (input, init) => {
        seen = { url: typeof input === 'string' ? input : 'other', init };
        return Promise.resolve(new Response('{}', { status: 401 }));
      },
    });
    await stub.me(' https://kb.example.org/ ', ' tok ');
    expect(seen?.url).toBe('https://kb.example.org/api/me');
    expect(seen?.init?.redirect).toBe('manual');
    expect(seen?.init?.headers).toEqual({
      Authorization: 'Bearer  tok ',
      Accept: 'application/json',
    });
  });
});
