import http, { type IncomingHttpHeaders } from 'node:http';
import net, { type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  KbReverseProxy,
  type KbProxyTarget,
  hostedKbProxyTarget,
  injectBridge,
  localKbProxyTarget,
} from '../../src/kb';

interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void;

class Upstream {
  readonly seen: Seen[] = [];
  handler: Handler = (_req, res) => {
    res.setHeader('content-type', 'text/plain');
    res.end('hello');
  };
  readonly sockets = new Set<Socket>();
  upgrades: { headers: IncomingHttpHeaders; url: string }[] = [];
  private readonly server: http.Server;
  port = 0;

  constructor() {
    this.server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        this.seen.push({
          method: req.method ?? '',
          url: req.url ?? '',
          headers: req.headers,
          body,
        });
        this.handler(req, res, body);
      });
    });
    this.server.on('connection', (s) => {
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
    });
    this.server.on('upgrade', (req, socket) => {
      this.upgrades.push({ headers: req.headers, url: req.url ?? '' });
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
      );
      socket.on('data', (d) => socket.write(Buffer.concat([Buffer.from('echo:'), d])));
      socket.on('error', () => undefined);
    });
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as net.AddressInfo).port;
    return this;
  }

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

const upstreams: Upstream[] = [];
const proxies: KbReverseProxy[] = [];

afterEach(async () => {
  await Promise.all(proxies.splice(0).map((p) => p.dispose()));
  await Promise.all(upstreams.splice(0).map((u) => u.close()));
});

async function upstream(): Promise<Upstream> {
  const u = await new Upstream().start();
  upstreams.push(u);
  return u;
}

async function proxyTo(
  target: KbProxyTarget,
  options: Partial<Parameters<typeof KbReverseProxy.start>[0]> = {},
) {
  const p = await KbReverseProxy.start({ target, ...options });
  proxies.push(p);
  return p;
}

const local = (u: Upstream, token = 'server-token-1'): KbProxyTarget =>
  localKbProxyTarget({ port: u.port, token });

/** A raw HTTP request with exactly the headers given (fetch refuses to set `Host`, for one). */
function raw(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path, headers, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

describe('KbReverseProxy access', () => {
  it('refuses a request without the session token and one with a wrong token', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u));

    for (const path of [
      '/',
      '/api/overview',
      '/wrong-token/',
      `/${p.sessionToken}x/`,
      `/x${p.sessionToken}/`,
      '//',
    ]) {
      const res = await raw(p.port, 'GET', path);
      expect(res.status, path).toBe(403);
      expect(res.body).toContain('session token');
    }
    expect(u.seen).toEqual([]);
  });

  it('refuses a request whose token is only a prefix of the real one, whatever the method', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u));
    for (const method of ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      const res = await raw(p.port, method, `/${p.sessionToken.slice(0, -1)}/api/x`);
      expect(res.status).toBe(403);
    }
    expect(u.seen).toEqual([]);
  });

  it('serves a request that carries the token as its first path segment', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u));
    const res = await fetch(`${p.origin}/${p.sessionToken}/api/overview?x=1`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('hello');
    expect(u.seen[0]?.url).toBe('/api/overview?x=1');
  });

  it('accepts the token as a header or as the cookie of a page it served', async () => {
    const u = await upstream();
    u.handler = (_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end('<html><head></head><body>page</body></html>');
    };
    const p = await proxyTo(local(u));

    const byHeader = await raw(p.port, 'GET', '/api/x', { 'x-acadus-proxy-token': p.sessionToken });
    expect(byHeader.status).toBe(200);
    expect(u.seen.at(-1)?.url).toBe('/api/x');
    expect(u.seen.at(-1)?.headers['x-acadus-proxy-token']).toBeUndefined();
    expect((await raw(p.port, 'GET', '/api/x', { 'x-acadus-proxy-token': 'nope' })).status).toBe(
      403,
    );

    const page = await raw(p.port, 'GET', `/${p.sessionToken}/`);
    const cookie = String(page.headers['set-cookie']).split(';')[0] ?? '';
    expect(cookie).toBe(`acadus_kbproxy_${p.port}=${p.sessionToken}`);
    expect(String(page.headers['set-cookie'])).toContain('HttpOnly');
    expect((await raw(p.port, 'GET', '/other/path', { cookie })).status).toBe(200);
    expect(
      (await raw(p.port, 'GET', '/other/path', { cookie: `acadus_kbproxy_${p.port}=wrong` }))
        .status,
    ).toBe(403);
    // A cookie of another proxy (another port) is no credential for this one.
    expect(
      (await raw(p.port, 'GET', '/other/path', { cookie: `acadus_kbproxy_1=${p.sessionToken}` }))
        .status,
    ).toBe(403);
  });

  it('redirects /<token> to /<token>/ so relative links stay under the prefix', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u));
    const res = await raw(p.port, 'GET', `/${p.sessionToken}?acadus-theme=dark`);
    expect(res.status).toBe(307);
    expect(res.headers.location).toBe(`/${p.sessionToken}/?acadus-theme=dark`);
    expect(u.seen).toEqual([]);
  });

  it('refuses a Host header that is not the machine itself, unless allowed', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u));
    const path = `/${p.sessionToken}/api/x`;
    expect((await raw(p.port, 'GET', path, { host: 'evil.example.org' })).status).toBe(403);
    expect((await raw(p.port, 'GET', path, { host: `evil.example.org:${p.port}` })).status).toBe(
      403,
    );
    expect((await raw(p.port, 'GET', path, { host: `localhost:${p.port}` })).status).toBe(200);
    expect((await raw(p.port, 'GET', path, { host: `[::1]:${p.port}` })).status).toBe(200);
    expect((await raw(p.port, 'GET', path, { host: `127.0.0.1` })).status).toBe(200);

    const forwarded = await proxyTo(local(u), { allowedHosts: ['Forwarded.Example.org'] });
    const fp = `/${forwarded.sessionToken}/x`;
    expect((await raw(forwarded.port, 'GET', fp, { host: 'forwarded.example.org' })).status).toBe(
      200,
    );
    expect((await raw(forwarded.port, 'GET', fp, { host: 'other.example.org' })).status).toBe(403);

    const any = await proxyTo(local(u), { allowAnyHost: true });
    expect(
      (await raw(any.port, 'GET', `/${any.sessionToken}/x`, { host: 'anything.test' })).status,
    ).toBe(200);
    expect((await raw(any.port, 'GET', '/x', { host: 'anything.test' })).status).toBe(403);
  });

  it('listens on the loopback interface only and has its own random token', async () => {
    const u = await upstream();
    const a = await proxyTo(local(u));
    const b = await proxyTo(local(u));
    expect(a.sessionToken).not.toBe(b.sessionToken);
    expect(a.sessionToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(a.port).not.toBe(b.port);
    expect(a.origin).toBe(`http://127.0.0.1:${a.port}`);
    expect(a.url('paper/x2024y-abc')).toBe(`${a.origin}/${a.sessionToken}/#/paper/x2024y-abc`);
    expect(a.url('', { theme: 'dark' })).toBe(`${a.origin}/${a.sessionToken}/?acadus-theme=dark#/`);
    const own = await proxyTo(local(u), { sessionToken: 'chosen_token' });
    expect(own.sessionToken).toBe('chosen_token');
  });
});

describe('KbReverseProxy forwarding', () => {
  it('adds the token header of a local server and drops the credentials of the webview', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u, 'server-token-1'));

    const res = await raw(p.port, 'GET', `/${p.sessionToken}/api/papers`, {
      cookie: 'a=b',
      authorization: 'Bearer from-the-webview',
      'x-acadus-token': 'forged',
      'x-acadus-proxy-token': p.sessionToken,
      origin: 'vscode-webview://abc',
      referer: 'vscode-webview://abc/index.html',
      accept: 'application/json',
      'accept-encoding': 'gzip',
      'x-csrf-token': 'keep-me',
    });

    expect(res.status).toBe(200);
    const seen = u.seen[0]?.headers ?? {};
    expect(seen['x-acadus-token']).toBe('server-token-1');
    expect(seen['cookie']).toBeUndefined();
    expect(seen['authorization']).toBeUndefined();
    expect(seen['x-acadus-proxy-token']).toBeUndefined();
    expect(seen['origin']).toBeUndefined();
    expect(seen['referer']).toBeUndefined();
    expect(seen['accept']).toBe('application/json');
    expect(seen['accept-encoding']).toBe('identity');
    expect(seen['x-csrf-token']).toBe('keep-me');
    // The upstream sees its own host, which acadus-kb checks against loopback names.
    expect(seen['host']).toBe(`127.0.0.1:${u.port}`);
    // The proxy's own token never reaches the target.
    expect(JSON.stringify(u.seen)).not.toContain(p.sessionToken);
  });

  it('forwards bodies and methods unchanged', async () => {
    const u = await upstream();
    u.handler = (_req, res, body) => {
      res.setHeader('content-type', 'application/json');
      res.statusCode = 201;
      res.end(JSON.stringify({ echoed: body }));
    };
    const p = await proxyTo(local(u));
    const payload = JSON.stringify({ text: 'ünï 项目 🧪', n: 'x'.repeat(200_000) });
    const res = await fetch(`${p.origin}/${p.sessionToken}/api/papers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { echoed: string }).echoed).toBe(payload);
    expect(u.seen[0]?.method).toBe('POST');
    expect(u.seen[0]?.headers['content-type']).toBe('application/json');

    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      const r = await fetch(`${p.origin}/${p.sessionToken}/api/x`, {
        method,
        body: method === 'DELETE' ? undefined : '{}',
      });
      expect(r.status).toBe(201);
    }
    expect(u.seen.map((s) => s.method)).toEqual(['POST', 'PUT', 'PATCH', 'DELETE']);
  });

  it('answers a HEAD request with the headers and no body', async () => {
    const u = await upstream();
    u.handler = (_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.setHeader('content-length', '24');
      res.end();
    };
    const p = await proxyTo(local(u));
    const res = await raw(p.port, 'HEAD', `/${p.sessionToken}/`);
    expect(res.status).toBe(200);
    expect(res.body).toBe('');
    expect(res.headers['content-length']).toBe('24');
  });

  it('passes other statuses through, with their bodies', async () => {
    const u = await upstream();
    u.handler = (req, res) => {
      res.statusCode = req.url === '/missing' ? 404 : 400;
      res.setHeader('content-type', 'application/json');
      res.end('{"error":"nope"}');
    };
    const p = await proxyTo(local(u));
    const missing = await fetch(`${p.origin}/${p.sessionToken}/missing`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'nope' });
    expect((await fetch(`${p.origin}/${p.sessionToken}/api/bad`)).status).toBe(400);
  });

  it('answers 502 when the target is not listening', async () => {
    const u = await upstream();
    const target = local(u);
    await u.close();
    upstreams.length = 0;
    const p = await proxyTo(target);
    const res = await fetch(`${p.origin}/${p.sessionToken}/api/x`);
    expect(res.status).toBe(502);
    expect(await res.text()).toContain('did not answer');
  });

  it('collapses dot segments before it looks for the token, so a path cannot climb out of the knowledge base', async () => {
    const u = await upstream();
    const p = await proxyTo(hostedTargetFor(u, 'hall'));
    // The token segment is climbed over: no token, no request.
    expect((await raw(p.port, 'GET', `/${p.sessionToken}/../../admin/users`)).status).toBe(403);
    expect((await raw(p.port, 'GET', `/${p.sessionToken}/%2e%2e/%2e%2e/admin`)).status).toBe(403);
    // Climbing within the knowledge base is fine, and climbing back over the token lands under it.
    expect((await raw(p.port, 'GET', `/${p.sessionToken}/api/../api/ok`)).status).toBe(200);
    expect(
      (await raw(p.port, 'GET', `/${p.sessionToken}/a/../../${p.sessionToken}/b`)).status,
    ).toBe(200);
    expect(u.seen.map((s) => s.url)).toEqual(['/kb/hall/api/ok', '/kb/hall/b']);
  });

  it('serves the bridge script itself and does not forward that request', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u));
    const res = await fetch(`${p.origin}/${p.sessionToken}/__acadus/bridge.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('javascript');
    const script = await res.text();
    expect(script).toContain("'acadus-theme'");
    expect(script).toContain('event.source !== window.parent');
    expect(u.seen).toEqual([]);
    // Without the token it is as closed as everything else.
    expect((await raw(p.port, 'GET', '/__acadus/bridge.js')).status).toBe(403);

    const plain = await proxyTo(local(u), { bridge: false });
    await fetch(`${plain.origin}/${plain.sessionToken}/__acadus/bridge.js`);
    expect(u.seen).toHaveLength(1);
  });
});

function hostedTargetFor(u: Upstream, slug: string, pat = 'acadus_pat_x'): KbProxyTarget {
  // Plain http to the local machine is accepted, like a hosted server on localhost.
  return hostedKbProxyTarget({ server: u.origin, slug }, pat);
}

describe('KbReverseProxy hosted targets', () => {
  it('adds the bearer token and maps the page to the knowledge base on the server', async () => {
    const u = await upstream();
    const p = await proxyTo(hostedTargetFor(u, 'hall', 'acadus_pat_secret'));
    await fetch(`${p.origin}/${p.sessionToken}/api/overview`, {
      headers: { authorization: 'Bearer webview' },
    });
    await fetch(`${p.origin}/${p.sessionToken}/`);
    expect(u.seen.map((s) => s.url)).toEqual(['/kb/hall/api/overview', '/kb/hall/']);
    expect(u.seen[0]?.headers['authorization']).toBe('Bearer acadus_pat_secret');
    expect(u.seen[0]?.headers['x-acadus-token']).toBeUndefined();
  });

  it('refuses a token for a remote host over plain http', () => {
    expect(() =>
      hostedKbProxyTarget({ server: 'http://kb.example.org', slug: 'hall' }, 'tok'),
    ).toThrow('A token must not travel over plain http');
    expect(() => hostedKbProxyTarget({ server: 'nonsense', slug: 'hall' }, 'tok')).toThrow();
    expect(() =>
      hostedKbProxyTarget({ server: 'https://kb.example.org', slug: 'Bad Slug' }, 'tok'),
    ).toThrow('not a knowledge base slug');
    const target = hostedKbProxyTarget(
      { server: 'https://kb.example.org:8443/acadus/', slug: 'hall' },
      'tok',
    );
    expect(target).toEqual({
      origin: 'https://kb.example.org:8443',
      basePath: '/acadus/kb/hall',
      headers: { Authorization: 'Bearer tok' },
    });
  });

  it('refuses to start with credentials aimed at a remote plain http address', async () => {
    await expect(
      KbReverseProxy.start({
        target: { origin: 'http://kb.example.org', headers: { Authorization: 'Bearer x' } },
      }),
    ).rejects.toThrow('plain http');
    await expect(
      KbReverseProxy.start({ target: { origin: 'ftp://x.test', headers: {} } }),
    ).rejects.toThrow('http or https');
    await expect(
      KbReverseProxy.start({ target: { origin: 'not a url', headers: {} } }),
    ).rejects.toThrow('not a URL');
  });

  it('never follows a redirect, so the token cannot reach another host', async () => {
    const elsewhere = await upstream();
    const u = await upstream();
    u.handler = (_req, res) => {
      res.statusCode = 302;
      res.setHeader('location', `${elsewhere.origin}/steal`);
      res.end();
    };
    const p = await proxyTo(hostedTargetFor(u, 'hall', 'acadus_pat_secret'));
    const res = await raw(p.port, 'GET', `/${p.sessionToken}/start`);
    expect(res.status).toBe(302);
    // An address outside the target is handed back as it is, for the webview to deal with.
    expect(res.headers.location).toBe(`${elsewhere.origin}/steal`);
    expect(elsewhere.seen).toEqual([]);
  });

  it('rewrites redirects into the knowledge base to the proxy address', async () => {
    const u = await upstream();
    const location: Record<string, string> = {
      '/a': `${u.origin}/kb/hall/api/next?x=1#frag`,
      '/b': '/kb/hall/other',
      '/c': 'relative/path',
      '/d': `${u.origin}/kb/hall`,
      '/e': '/kb/other-kb/',
      '/f': `${u.origin}/kb/hall-evil/x`,
    };
    u.handler = (req, res) => {
      res.statusCode = 303;
      res.setHeader('location', location[(req.url ?? '').replace('/kb/hall', '')] ?? '/');
      res.end();
    };
    const p = await proxyTo(hostedTargetFor(u, 'hall'));
    const get = async (path: string) =>
      (await raw(p.port, 'GET', `/${p.sessionToken}${path}`)).headers.location;
    expect(await get('/a')).toBe(`/${p.sessionToken}/api/next?x=1#frag`);
    expect(await get('/b')).toBe(`/${p.sessionToken}/other`);
    expect(await get('/c')).toBe(`/${p.sessionToken}/relative/path`);
    expect(await get('/d')).toBe(`/${p.sessionToken}/`);
    // Another knowledge base of the same server is reachable only through the cookie route.
    expect(await get('/e')).toBe('/kb/other-kb/');
    expect(await get('/f')).toBe('/kb/hall-evil/x');
  });

  it('maps redirects of a local server under the prefix', async () => {
    const u = await upstream();
    u.handler = (_req, res) => {
      res.statusCode = 303;
      res.setHeader('location', '/');
      res.end();
    };
    const p = await proxyTo(local(u));
    const res = await raw(p.port, 'GET', `/${p.sessionToken}/?token=abc`);
    expect(res.headers.location).toBe(`/${p.sessionToken}/`);
  });

  it('reaches another knowledge base of the server by the cookie route', async () => {
    const u = await upstream();
    u.handler = (_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end('<html><head></head></html>');
    };
    const p = await proxyTo(hostedTargetFor(u, 'hall'));
    const page = await raw(p.port, 'GET', `/${p.sessionToken}/`);
    const cookie = String(page.headers['set-cookie']).split(';')[0] ?? '';
    await raw(p.port, 'GET', '/kb/other/api/me', { cookie });
    expect(u.seen.at(-1)?.url).toBe('/kb/other/api/me');
    expect(u.seen.at(-1)?.headers['authorization']).toBe('Bearer acadus_pat_x');
  });

  it('can be pointed at another target while it runs', async () => {
    const first = await upstream();
    const second = await upstream();
    const p = await proxyTo(local(first, 'one'));
    await fetch(`${p.origin}/${p.sessionToken}/a`);
    p.retarget(local(second, 'two'));
    await fetch(`${p.origin}/${p.sessionToken}/b`);
    expect(first.seen.map((s) => s.url)).toEqual(['/a']);
    expect(second.seen.map((s) => s.url)).toEqual(['/b']);
    expect(second.seen[0]?.headers['x-acadus-token']).toBe('two');
    expect(() =>
      p.retarget({ origin: 'http://kb.example.org', headers: { Authorization: 'x' } }),
    ).toThrow();
  });
});

describe('KbReverseProxy responses', () => {
  it('removes the headers that block embedding and the cookies of the target', async () => {
    const u = await upstream();
    u.handler = (_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.setHeader('x-frame-options', 'DENY');
      res.setHeader('set-cookie', ['session=abc; Path=/', 'acadus_token=zzz']);
      res.setHeader('strict-transport-security', 'max-age=31536000');
      res.setHeader(
        'content-security-policy',
        "default-src 'self'; frame-ancestors 'none'; script-src 'self'",
      );
      res.setHeader('x-content-type-options', 'nosniff');
      res.end('{}');
    };
    const p = await proxyTo(local(u));
    const res = await raw(p.port, 'GET', `/${p.sessionToken}/api/x`);
    expect(res.headers['x-frame-options']).toBeUndefined();
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.headers['strict-transport-security']).toBeUndefined();
    expect(res.headers['content-security-policy']).toBe("default-src 'self'; script-src 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('drops a policy that only said frame-ancestors', async () => {
    const u = await upstream();
    u.handler = (_req, res) => {
      res.setHeader('content-security-policy', "frame-ancestors 'none'");
      res.setHeader('content-type', 'text/plain');
      res.end('x');
    };
    const p = await proxyTo(local(u));
    expect(
      (await raw(p.port, 'GET', `/${p.sessionToken}/x`)).headers['content-security-policy'],
    ).toBeUndefined();
  });

  it('injects the bridge script into HTML pages and fixes the length', async () => {
    const u = await upstream();
    const html =
      '<!doctype html><html><head><title>x</title></head><body><script src="app.js"></script></body></html>';
    u.handler = (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.setHeader('content-length', String(Buffer.byteLength(html)));
      res.end(html);
    };
    const p = await proxyTo(local(u));
    const res = await raw(p.port, 'GET', `/${p.sessionToken}/`);
    const tag = `<script src="/${p.sessionToken}/__acadus/bridge.js"></script>`;
    expect(res.body).toBe(html.replace('</head>', `${tag}</head>`));
    expect(res.headers['content-length']).toBe(String(Buffer.byteLength(res.body)));

    // Not into a page of the cookie route, a script, or a compressed page.
    const viaHeader = await raw(p.port, 'GET', '/', { 'x-acadus-proxy-token': p.sessionToken });
    expect(viaHeader.body).toBe(html);
    u.handler = (_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.setHeader('content-encoding', 'br');
      res.end('x');
    };
    expect((await raw(p.port, 'GET', `/${p.sessionToken}/`)).body).toBe('x');
    u.handler = (_req, res) => {
      res.setHeader('content-type', 'application/javascript');
      res.end('var a = 1; </head>');
    };
    expect((await raw(p.port, 'GET', `/${p.sessionToken}/app.js`)).body).toBe('var a = 1; </head>');
    const off = await proxyTo(local(u), { bridge: false });
    u.handler = (_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end(html);
    };
    expect((await raw(off.port, 'GET', `/${off.sessionToken}/`)).body).toBe(html);
  });

  it('places the tag before the first script when a page has no head', () => {
    expect(injectBridge('<body><script>a</script></body>', 'T')).toBe(
      '<body><script src="/T/__acadus/bridge.js"></script><script>a</script></body>',
    );
    expect(injectBridge('plain', 'T')).toBe('<script src="/T/__acadus/bridge.js"></script>plain');
    expect(injectBridge('<HEAD></HEAD >', 'T')).toBe(
      '<HEAD><script src="/T/__acadus/bridge.js"></script></HEAD >',
    );
  });

  it('does not touch an error page', async () => {
    const u = await upstream();
    u.handler = (_req, res) => {
      res.statusCode = 401;
      res.setHeader('content-type', 'text/html');
      res.end('<html><head></head>login</html>');
    };
    const p = await proxyTo(local(u));
    expect((await raw(p.port, 'GET', `/${p.sessionToken}/`)).body).toBe(
      '<html><head></head>login</html>',
    );
  });

  it('answers 502 for an HTML page that is too large to inject into', async () => {
    const u = await upstream();
    u.handler = (_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end('x'.repeat(5 * 1024 * 1024));
    };
    const p = await proxyTo(local(u));
    expect((await raw(p.port, 'GET', `/${p.sessionToken}/`)).status).toBe(502);
  });

  it('keeps non-ASCII text and binary bodies intact', async () => {
    const u = await upstream();
    const bytes = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 256));
    u.handler = (req, res) => {
      if (req.url === '/font.woff2') {
        res.setHeader('content-type', 'font/woff2');
        res.end(bytes);
      } else {
        res.setHeader('content-type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ t: 'ünï 项目 🧪' }));
      }
    };
    const p = await proxyTo(local(u));
    const font = Buffer.from(
      await (await fetch(`${p.origin}/${p.sessionToken}/font.woff2`)).arrayBuffer(),
    );
    expect(font.equals(bytes)).toBe(true);
    expect(await (await fetch(`${p.origin}/${p.sessionToken}/x`)).json()).toEqual({
      t: 'ünï 项目 🧪',
    });
  });
});

describe('KbReverseProxy event streams', () => {
  it('passes server-sent events through as they arrive', async () => {
    const u = await upstream();
    let release: () => void = () => undefined;
    const second = new Promise<void>((resolve) => {
      release = resolve;
    });
    u.handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write('data: {"n":1}\n\n');
      void second.then(() => {
        res.write('data: {"n":2}\n\nevent: end\ndata: {}\n\n');
        res.end();
      });
    };
    const p = await proxyTo(local(u));

    const res = await fetch(`${p.origin}/${p.sessionToken}/api/stream/job-1`);
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const first = await reader.read();
    // The first event is here while the upstream response is still open.
    expect(new TextDecoder().decode(first.value)).toBe('data: {"n":1}\n\n');
    release();
    let rest = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += new TextDecoder().decode(value);
    }
    expect(rest).toBe('data: {"n":2}\n\nevent: end\ndata: {}\n\n');
  });

  it('opens the stream before the first event, so the client knows it is connected', async () => {
    const u = await upstream();
    u.handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.flushHeaders();
      // No event for a long time.
    };
    const p = await proxyTo(local(u));
    const controller = new AbortController();
    const res = await fetch(`${p.origin}/${p.sessionToken}/api/stream/x`, {
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    controller.abort();
  });

  it('ends the upstream request when the client goes away', async () => {
    const u = await upstream();
    let closed: () => void = () => undefined;
    const upstreamClosed = new Promise<void>((resolve) => {
      closed = resolve;
    });
    u.handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': hi\n\n');
      res.on('close', closed);
    };
    const p = await proxyTo(local(u));
    const controller = new AbortController();
    const res = await fetch(`${p.origin}/${p.sessionToken}/api/stream/x`, {
      signal: controller.signal,
    });
    await (res.body as ReadableStream<Uint8Array>).getReader().read();
    controller.abort();
    await Promise.race([
      upstreamClosed,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('the upstream request stayed open')), 5000),
      ),
    ]);
  });

  it('closes a running stream when the proxy is disposed', async () => {
    const u = await upstream();
    u.handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': hi\n\n');
    };
    const p = await proxyTo(local(u));
    const res = await fetch(`${p.origin}/${p.sessionToken}/api/stream/x`);
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    await p.dispose();
    // The stream ends, or the connection is reset: either way the reader stops waiting.
    await expect(
      (async () => {
        for (;;) {
          const { done } = await reader.read();
          if (done) return 'ended';
        }
      })().catch(() => 'ended'),
    ).resolves.toBe('ended');
    await expect(fetch(`${p.origin}/${p.sessionToken}/x`)).rejects.toThrow();
  });
});

describe('KbReverseProxy upgrades', () => {
  function upgrade(
    port: number,
    path: string,
    headers: Record<string, string> = {},
  ): Promise<{ head: string; socket: Socket }> {
    return new Promise((resolve, reject) => {
      const socket = net.connect(port, '127.0.0.1', () => {
        const lines = [
          `GET ${path} HTTP/1.1`,
          `Host: 127.0.0.1:${port}`,
          'Connection: Upgrade',
          'Upgrade: websocket',
          'Sec-WebSocket-Key: abc',
          ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
        ];
        socket.write(`${lines.join('\r\n')}\r\n\r\n`);
      });
      let head = '';
      socket.on('data', function onData(chunk: Buffer) {
        head += chunk.toString('utf8');
        if (head.includes('\r\n\r\n')) {
          socket.off('data', onData);
          resolve({ head, socket });
        }
      });
      socket.on('error', reject);
    });
  }

  it('tunnels an upgrade with the token header added and the credentials of the webview dropped', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u, 'server-token-1'));
    const { head, socket } = await upgrade(p.port, `/${p.sessionToken}/ws/live?x=1`, {
      Cookie: 'a=b',
      Authorization: 'Bearer webview',
    });
    expect(head).toContain('101 Switching Protocols');
    expect(u.upgrades[0]?.url).toBe('/ws/live?x=1');
    expect(u.upgrades[0]?.headers['x-acadus-token']).toBe('server-token-1');
    expect(u.upgrades[0]?.headers['cookie']).toBeUndefined();
    expect(u.upgrades[0]?.headers['authorization']).toBeUndefined();
    expect(u.upgrades[0]?.headers['host']).toBe(`127.0.0.1:${u.port}`);
    const echoed = await new Promise<string>((resolve) => {
      socket.once('data', (d: Buffer) => resolve(d.toString('utf8')));
      socket.write('ping');
    });
    expect(echoed).toBe('echo:ping');
    socket.destroy();
  });

  it('refuses an upgrade without the token', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u));
    const { head, socket } = await upgrade(p.port, '/ws/live');
    expect(head).toContain('403 Forbidden');
    socket.destroy();
    expect(u.upgrades).toEqual([]);
  });

  it('refuses an upgrade with a Host header it does not allow', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u));
    const result = await new Promise<string>((resolve) => {
      const socket = net.connect(p.port, '127.0.0.1', () => {
        socket.write(
          `GET /${p.sessionToken}/ws HTTP/1.1\r\nHost: evil.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
        );
      });
      socket.on('data', (d: Buffer) => {
        resolve(d.toString('utf8'));
        socket.destroy();
      });
    });
    expect(result).toContain('403 Forbidden');
    expect(u.upgrades).toEqual([]);
  });

  it('answers 502 when the target is gone', async () => {
    const u = await upstream();
    const target = local(u);
    await u.close();
    upstreams.length = 0;
    const p = await proxyTo(target);
    const { head, socket } = await upgrade(p.port, `/${p.sessionToken}/ws`);
    expect(head).toContain('502 Bad Gateway');
    socket.destroy();
  });
});

describe('KbReverseProxy robustness', () => {
  it('survives a malformed request and keeps serving', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u));
    await new Promise<void>((resolve) => {
      const socket = net.connect(p.port, '127.0.0.1', () =>
        socket.write('NOT HTTP AT ALL\r\n\r\n'),
      );
      socket.on('close', () => resolve());
      socket.on('error', () => resolve());
      socket.on('data', () => undefined);
    });
    expect((await fetch(`${p.origin}/${p.sessionToken}/ok`)).status).toBe(200);
  });

  it('copes with many requests at once', async () => {
    const u = await upstream();
    u.handler = (req, res) => {
      setTimeout(() => res.end(req.url), Math.random() * 20);
    };
    const p = await proxyTo(local(u));
    const answers = await Promise.all(
      Array.from({ length: 60 }, async (_, i) =>
        (await fetch(`${p.origin}/${p.sessionToken}/r${i}`)).text(),
      ),
    );
    expect(answers).toEqual(Array.from({ length: 60 }, (_, i) => `/r${i}`));
  });

  it('cancels a request that is still being sent when the client leaves', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u));
    await new Promise<void>((resolve) => {
      const socket = net.connect(p.port, '127.0.0.1', () => {
        socket.write(
          `POST /${p.sessionToken}/api/x HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 1000\r\n\r\npartial`,
        );
        setTimeout(() => {
          socket.destroy();
          resolve();
        }, 100);
      });
    });
    // The proxy still answers afterwards.
    expect((await fetch(`${p.origin}/${p.sessionToken}/ok`)).status).toBe(200);
  });

  it('can be disposed twice', async () => {
    const u = await upstream();
    const p = await proxyTo(local(u));
    await p.dispose();
    await expect(p.dispose()).resolves.toBeUndefined();
  });
});
