import http from 'node:http';
import vm from 'node:vm';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { KbReverseProxy, localKbProxyTarget } from '../../src/kb';

const servers: http.Server[] = [];
const proxies: KbReverseProxy[] = [];

afterEach(async () => {
  await Promise.all(proxies.splice(0).map((p) => p.dispose()));
  await Promise.all(
    servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))),
  );
});

async function startProxy(): Promise<KbReverseProxy> {
  const upstream = http.createServer((_req, res) => res.end('ok'));
  servers.push(upstream);
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const port = (upstream.address() as AddressInfo).port;
  const proxy = await KbReverseProxy.start({ target: localKbProxyTarget({ port, token: 't' }) });
  proxies.push(proxy);
  return proxy;
}

function rawGet(port: number, host: string, path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('KbReverseProxy.allowHost', () => {
  it('refuses a forwarded host until it is allowed, and then accepts it', async () => {
    const proxy = await startProxy();
    const path = `/${proxy.sessionToken}/healthz`;
    expect(await rawGet(proxy.port, 'abc-1234.app.github.dev', path)).toBe(403);
    proxy.allowHost('ABC-1234.app.github.dev');
    expect(await rawGet(proxy.port, 'abc-1234.app.github.dev', path)).toBe(200);
    expect(await rawGet(proxy.port, 'other.example', path)).toBe(403);
  });
});

/** The bridge script, run against a stand-in page that records what it posts to its parent. */
async function runBridge(options: { framed: boolean; href?: string }) {
  const proxy = await startProxy();
  const script = await (
    await fetch(`${proxy.origin}/${proxy.sessionToken}/__acadus/bridge.js`)
  ).text();
  const posted: unknown[] = [];
  const listeners = new Map<string, ((event: never) => void)[]>();
  const add = (type: string, fn: (event: never) => void) =>
    listeners.set(type, [...(listeners.get(type) ?? []), fn]);
  const parent = { postMessage: (m: unknown) => void posted.push(m) };
  const opened: unknown[][] = [];
  const win: Record<string, unknown> = {
    addEventListener: add,
    open: (...args: unknown[]) => void opened.push(args),
  };
  win['parent'] = options.framed ? parent : win;
  const location = { search: '', hash: '#/paper/x', href: options.href ?? 'http://127.0.0.1:9/t/' };
  const doc = { addEventListener: add, documentElement: { dataset: {} as Record<string, string> } };
  const sandbox = {
    window: win,
    document: doc,
    location: { ...location, origin: new URL(location.href).origin },
    localStorage: { setItem: () => undefined },
    URL,
    URLSearchParams,
  };
  new vm.Script(script).runInNewContext(sandbox);
  return { posted, listeners, win, opened };
}

describe('the bridge script in a frame', () => {
  it('reports the page location on load and on every hash change', async () => {
    const { posted, listeners } = await runBridge({ framed: true });
    for (const fn of listeners.get('hashchange') ?? []) fn(undefined as never);
    for (const fn of listeners.get('load') ?? []) fn(undefined as never);
    expect(posted).toEqual([
      { type: 'acadus-location', hash: '#/paper/x' },
      { type: 'acadus-location', hash: '#/paper/x' },
    ]);
  });

  it('hands a click on a link that leaves its origin to the parent and cancels it', async () => {
    const { posted, listeners } = await runBridge({ framed: true });
    let prevented = false;
    const anchor = { href: 'https://example.org/paper.pdf' };
    const event = {
      target: { closest: () => anchor },
      preventDefault: () => void (prevented = true),
    };
    for (const fn of listeners.get('click') ?? []) fn(event as never);
    expect(prevented).toBe(true);
    expect(posted).toEqual([
      { type: 'acadus-open-external', url: 'https://example.org/paper.pdf' },
    ]);
  });

  it('leaves links of its own origin and non-http links alone', async () => {
    const { posted, listeners } = await runBridge({ framed: true });
    for (const href of ['http://127.0.0.1:9/other', 'mailto:a@b.c', 'javascript:void(0)']) {
      let prevented = false;
      const event = {
        target: { closest: () => ({ href }) },
        preventDefault: () => void (prevented = true),
      };
      for (const fn of listeners.get('click') ?? []) fn(event as never);
      expect(prevented).toBe(false);
    }
    expect(posted).toEqual([]);
  });

  it('sends window.open to an external address to the parent and returns null', async () => {
    const { posted, win } = await runBridge({ framed: true });
    expect((win['open'] as (u: string) => unknown)('https://example.org/x')).toBeNull();
    expect(posted).toEqual([{ type: 'acadus-open-external', url: 'https://example.org/x' }]);
  });

  it('does nothing toward a parent when the page is not framed', async () => {
    const { posted, listeners } = await runBridge({ framed: false });
    expect(listeners.has('hashchange')).toBe(false);
    expect(listeners.has('click')).toBe(false);
    expect(posted).toEqual([]);
  });
});
