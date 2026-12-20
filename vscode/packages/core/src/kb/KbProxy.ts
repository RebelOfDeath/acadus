import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import net, { type Socket } from 'node:net';
import tls from 'node:tls';
import { type Logger, NULL_LOGGER } from '../contracts';
import { KbServers } from './KbServers';

/**
 * The reverse proxy behind the knowledge base tab (decision L8). The tab is a webview that shows acadus-kb's
 * web UI. A webview cannot add request headers to the pages it loads, and acadus-kb wants one: its local
 * server reads `X-Acadus-Token`, a hosted server reads `Authorization: Bearer <token>`. This proxy listens on
 * `127.0.0.1` on a random port, forwards every request to one fixed target, and adds the headers there. The
 * extension hands the webview `asExternalUri` of {@link KbReverseProxy.url}, so remote workspaces work.
 *
 * What it guarantees:
 * - A request is served only when it carries the proxy's own per-session token: as the first path segment
 *   (`/<token>/...`, the form the tab uses), as the header `X-Acadus-Proxy-Token`, or as the cookie it sets
 *   itself for pages it served. Everything else gets 403, so another page or process on the machine that
 *   finds the port gets nothing. Tokens are compared in constant time.
 * - The target's credentials never reach the webview and never leave for another host: only one target
 *   origin is ever contacted, redirects are not followed (a `Location` goes back to the webview, rewritten
 *   when it points into the target), and a hosted target with a token is refused unless the address may
 *   carry one (https, or http to localhost).
 * - Headers the webview sends that could carry credentials (`Cookie`, `Authorization`, `X-Acadus-Token`) are
 *   dropped. `Set-Cookie` from the target is dropped, so no token ends up in a cookie shared between
 *   knowledge bases (cookies are shared across ports of one host).
 * - acadus-kb's web UI uses server-sent events (`api/stream/<id>`) and no websockets. Event streams are
 *   passed through as they arrive, and a client that goes away ends the upstream request. A websocket upgrade
 *   is tunnelled through the same checks, in case a later web UI uses one.
 * - The frame-blocking headers of a hosted server (`X-Frame-Options`, CSP `frame-ancestors`) are removed so
 *   the page can be embedded. The proxy serves a small script, `<prefix>/__acadus/bridge.js`, that it injects
 *   into HTML pages: it applies the theme (`?acadus-theme=light|dark` on the first URL, or a
 *   `{type: 'acadus-theme', theme}` message from the parent frame) and moves the page to a route
 *   (`{type: 'acadus-route', route}`). In the other direction, a page that runs in a frame tells the parent
 *   where it is (`{type: 'acadus-location', hash}` on load and on every hash change) and hands links and
 *   `window.open` calls that leave its origin to the parent (`{type: 'acadus-open-external', url}`), so the
 *   tab can open them in the system browser.
 */

export interface KbProxyTarget {
  /** `http://127.0.0.1:8421` for a local server, `https://kb.example.org` for a hosted one. */
  readonly origin: string;
  /** Where the knowledge base lives on that origin: empty for a local server, `/kb/<slug>` for a hosted one. */
  readonly basePath?: string;
  /** Headers added to every request sent to the target. */
  readonly headers: Readonly<Record<string, string>>;
}

/** The target of a local `acadus-kb serve web`: its port and its own token. */
export function localKbProxyTarget(server: { port: number; token: string }): KbProxyTarget {
  return {
    origin: `http://127.0.0.1:${server.port}`,
    basePath: '',
    headers: { 'X-Acadus-Token': server.token },
  };
}

/** The target of a hosted knowledge base. Throws when the server address may not carry a token. */
export function hostedKbProxyTarget(
  kb: { server: string; slug: string },
  pat: string,
): KbProxyTarget {
  const server = KbServers.normalize(kb.server);
  const problem = server === undefined ? KbServers.problem(kb.server) : KbServers.problem(server);
  if (server === undefined || problem !== undefined) {
    throw new Error(problem ?? 'This server address cannot be used.');
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(kb.slug))
    throw new Error(`'${kb.slug}' is not a knowledge base slug.`);
  const origin = KbServers.origin(server);
  if (origin === undefined) throw new Error('This server address cannot be used.');
  const basePath = new URL(server).pathname.replace(/\/+$/, '');
  return {
    origin,
    basePath: `${basePath}/kb/${kb.slug}`,
    headers: { Authorization: `Bearer ${pat}` },
  };
}

export interface KbProxyOptions {
  target: KbProxyTarget;
  /** The proxy's own session token. Default: 24 random bytes in URL-safe Base64. */
  sessionToken?: string;
  /** Host names besides `127.0.0.1`, `localhost` and `[::1]` that a request may name (a forwarded address from `asExternalUri`). */
  allowedHosts?: readonly string[];
  /** Accept any `Host` header. The token still guards every request. For tunnels that rewrite the host. */
  allowAnyHost?: boolean;
  /** Inject the bridge script into HTML pages. Default true. */
  bridge?: boolean;
  /** Address to listen on. Default `127.0.0.1`. */
  listenHost?: string;
  log?: Logger;
}

const HOP_BY_HOP: ReadonlySet<string> = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/** Request headers that never go to the target: the webview's own credentials and the ones the proxy sets. */
const DROPPED_REQUEST: ReadonlySet<string> = new Set([
  'host',
  'cookie',
  'authorization',
  'x-acadus-token',
  'x-acadus-proxy-token',
  'accept-encoding',
  'origin',
  'referer',
]);

const BRIDGE_SOURCE = `(function () {
  var theme = function (t) {
    if (t !== 'light' && t !== 'dark') return;
    try { localStorage.setItem('acadus-theme', t); } catch (e) {}
    document.documentElement.dataset.theme = t;
  };
  try { theme(new URLSearchParams(location.search).get('acadus-theme')); } catch (e) {}
  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var d = event.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'acadus-theme') theme(d.theme);
    else if (d.type === 'acadus-route' && typeof d.route === 'string') {
      location.hash = '#/' + d.route.replace(/^#?\\/?/, '');
    }
  });
  if (window.parent === window) return;
  var post = function (message) {
    try { window.parent.postMessage(message, '*'); } catch (e) {}
  };
  var report = function () { post({ type: 'acadus-location', hash: location.hash }); };
  window.addEventListener('hashchange', report);
  window.addEventListener('load', report);
  var external = function (href) {
    try {
      var url = new URL(href, location.href);
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== location.origin
        ? url.href : undefined;
    } catch (e) { return undefined; }
  };
  document.addEventListener('click', function (event) {
    var anchor = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    var url = anchor ? external(anchor.href) : undefined;
    if (url === undefined) return;
    event.preventDefault();
    post({ type: 'acadus-open-external', url: url });
  }, true);
  var open = window.open;
  window.open = function (href) {
    var url = href === undefined || href === null ? undefined : external(String(href));
    if (url === undefined) return open.apply(window, arguments);
    post({ type: 'acadus-open-external', url: url });
    return null;
  };
})();
`;

const MAX_HTML_BYTES = 4 * 1024 * 1024;

function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest();
}

function sameSecret(given: string | undefined, expected: string): boolean {
  if (given === undefined) return false;
  return timingSafeEqual(digest(given), digest(expected));
}

function lowerHeaderNames(headers: Readonly<Record<string, string>>): Set<string> {
  return new Set(Object.keys(headers).map((k) => k.toLowerCase()));
}

function hostnameOf(hostHeader: string | undefined): string | undefined {
  if (hostHeader === undefined) return undefined;
  const text = hostHeader.trim().toLowerCase();
  if (text.startsWith('[')) {
    const close = text.indexOf(']');
    return close < 0 ? undefined : text.slice(0, close + 1);
  }
  const colon = text.lastIndexOf(':');
  return colon >= 0 ? text.slice(0, colon) : text;
}

function parseCookies(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (header ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) out.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  return out;
}

/** `frame-ancestors ...` removed from a CSP value; `undefined` when nothing else is left. */
function withoutFrameAncestors(csp: string): string | undefined {
  const rest = csp
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d !== '' && !/^frame-ancestors(\s|$)/i.test(d));
  return rest.length > 0 ? rest.join('; ') : undefined;
}

interface Routed {
  /** Path and query to request from the target. */
  upstreamPath: string;
  /** True when the path came with the token as its first segment. */
  viaPrefix: boolean;
  /** The part after the token, for the bridge route. */
  rest: string;
}

/** A reverse proxy to one knowledge base web UI. See the file comment for what it guarantees. */
export class KbReverseProxy {
  readonly sessionToken: string;
  private target: KbProxyTarget;
  private readonly server: http.Server;
  private readonly sockets = new Set<Socket>();
  private readonly allowedHosts: Set<string>;
  private readonly allowAnyHost: boolean;
  private readonly bridge: boolean;
  private readonly log: Logger;
  private listeningPort = 0;

  private constructor(options: KbProxyOptions) {
    this.sessionToken = options.sessionToken ?? randomBytes(24).toString('base64url');
    this.target = checkTarget(options.target);
    this.allowedHosts = new Set([
      '127.0.0.1',
      'localhost',
      '[::1]',
      ...(options.allowedHosts ?? []).map((h) => h.toLowerCase()),
    ]);
    this.allowAnyHost = options.allowAnyHost ?? false;
    this.bridge = options.bridge ?? true;
    this.log = options.log ?? NULL_LOGGER;
    this.server = http.createServer((req, res) => this.handle(req, res));
    this.server.on('upgrade', (req, socket, head) =>
      this.handleUpgrade(req, socket as Socket, head),
    );
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
    this.server.on('clientError', (_error, socket) => {
      if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      else socket.destroy();
    });
  }

  /** Start listening. Resolves once the port is known. */
  static async start(options: KbProxyOptions): Promise<KbReverseProxy> {
    const proxy = new KbReverseProxy(options);
    await new Promise<void>((resolve, reject) => {
      proxy.server.once('error', reject);
      proxy.server.listen(0, options.listenHost ?? '127.0.0.1', () => {
        proxy.server.off('error', reject);
        const address = proxy.server.address();
        proxy.listeningPort = typeof address === 'object' && address ? address.port : 0;
        resolve();
      });
    });
    return proxy;
  }

  get port(): number {
    return this.listeningPort;
  }

  /** `http://127.0.0.1:<port>`. Give a webview `asExternalUri` of {@link url}, not of this. */
  get origin(): string {
    return `http://127.0.0.1:${this.listeningPort}`;
  }

  /**
   * The address of the knowledge base page for the webview: `<origin>/<token>/[?query]#/<route>`. `theme`
   * (`light` or `dark`) is applied by the bridge script before the page starts.
   */
  url(route = '', options: { theme?: 'light' | 'dark' } = {}): string {
    const query = options.theme ? `?acadus-theme=${options.theme}` : '';
    return `${this.origin}/${this.sessionToken}/${query}#/${route.trim().replace(/^#/, '').replace(/^\//, '')}`;
  }

  /**
   * Accept one more host name in the `Host` header, for the address a forwarded port gets from `asExternalUri`
   * (known only after the proxy listens, since some hosts put the port in the name).
   */
  allowHost(host: string): void {
    this.allowedHosts.add(host.toLowerCase());
  }

  /** Point the proxy at another target (the web server restarted on a new port, a token was renewed). Open connections finish as they are. */
  retarget(target: KbProxyTarget): void {
    this.target = checkTarget(target);
  }

  /** Stop listening and close every connection, including event streams and tunnels. */
  async dispose(): Promise<void> {
    const closed = new Promise<void>((resolve) => this.server.close(() => resolve()));
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    await closed;
  }

  // --- Request handling --------------------------------------------------------------------------

  private hostAllowed(req: IncomingMessage): boolean {
    if (this.allowAnyHost) return true;
    const host = hostnameOf(req.headers.host);
    return host !== undefined && this.allowedHosts.has(host);
  }

  private cookieName(): string {
    return `acadus_kbproxy_${this.listeningPort}`;
  }

  /** The target path for a request, or `undefined` when the request carries no valid token. */
  private route(req: IncomingMessage): Routed | undefined {
    const raw = req.url ?? '/';
    let url: URL;
    try {
      url = new URL(raw, 'http://proxy.invalid');
    } catch {
      return undefined;
    }
    const segments = url.pathname.split('/');
    const first = segments[1];
    if (first !== undefined && first !== '' && sameSecret(safeDecode(first), this.sessionToken)) {
      const rest = `/${segments.slice(2).join('/')}`;
      return {
        upstreamPath: `${this.target.basePath ?? ''}${rest}${url.search}`,
        viaPrefix: true,
        rest,
      };
    }
    const header = req.headers['x-acadus-proxy-token'];
    const cookie = parseCookies(req.headers.cookie).get(this.cookieName());
    const supplied = Array.isArray(header) ? header[0] : header;
    if (sameSecret(supplied, this.sessionToken) || sameSecret(cookie, this.sessionToken)) {
      return { upstreamPath: `${url.pathname}${url.search}`, viaPrefix: false, rest: url.pathname };
    }
    return undefined;
  }

  private refuse(res: ServerResponse, status: number, message: string): void {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(status, {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(message),
    });
    res.end(message);
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    if (!this.hostAllowed(req)) {
      this.refuse(res, 403, 'Forbidden: unexpected Host header.');
      return;
    }
    const routed = this.route(req);
    if (routed === undefined) {
      this.refuse(
        res,
        403,
        'Forbidden: this address needs the session token of the extension that opened it.',
      );
      return;
    }
    // `/<token>` without the slash: relative paths of the page would resolve outside the prefix.
    if (
      routed.viaPrefix &&
      new URL(req.url ?? '/', 'http://proxy.invalid').pathname === `/${this.sessionToken}`
    ) {
      const search = new URL(req.url ?? '/', 'http://proxy.invalid').search;
      res.writeHead(307, {
        location: `/${this.sessionToken}/${search}`,
        'cache-control': 'no-store',
      });
      res.end();
      return;
    }
    if (routed.viaPrefix && this.bridge && routed.rest === '/__acadus/bridge.js') {
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(BRIDGE_SOURCE),
      });
      res.end(req.method === 'HEAD' ? undefined : BRIDGE_SOURCE);
      return;
    }
    this.forward(req, res, routed);
  }

  private forward(req: IncomingMessage, res: ServerResponse, routed: Routed): void {
    const target = this.target;
    const origin = new URL(target.origin);
    const secure = origin.protocol === 'https:';
    const dropped = lowerHeaderNames(target.headers);
    const headers: Record<string, string | string[]> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      const lower = name.toLowerCase();
      if (HOP_BY_HOP.has(lower) || DROPPED_REQUEST.has(lower) || dropped.has(lower)) continue;
      headers[lower] = value;
    }
    for (const [name, value] of Object.entries(target.headers)) headers[name] = value;
    headers['host'] = origin.host;
    headers['accept-encoding'] = 'identity';

    const request = (secure ? https : http).request(
      {
        protocol: origin.protocol,
        hostname: origin.hostname.replace(/^\[|\]$/g, ''),
        port: origin.port === '' ? (secure ? 443 : 80) : Number(origin.port),
        method: req.method,
        path: routed.upstreamPath,
        headers,
        agent: false,
      },
      (upstream) => this.relay(req, res, upstream, routed),
    );
    request.on('error', (error: NodeJS.ErrnoException) => {
      this.log.warn(
        `Knowledge base proxy: the target did not answer (${error.code ?? error.message}).`,
      );
      this.refuse(res, 502, `The knowledge base did not answer (${error.code ?? 'error'}).`);
    });
    // A client that goes away ends the upstream request, which ends an event stream.
    res.on('close', () => {
      if (!res.writableFinished) request.destroy();
    });
    req.on('aborted', () => request.destroy());
    req.pipe(request);
  }

  private relay(
    req: IncomingMessage,
    res: ServerResponse,
    upstream: IncomingMessage,
    routed: Routed,
  ): void {
    const status = upstream.statusCode ?? 502;
    const out: Record<string, string | string[]> = {};
    for (const [name, value] of Object.entries(upstream.headers)) {
      if (value === undefined) continue;
      const lower = name.toLowerCase();
      if (HOP_BY_HOP.has(lower)) continue;
      if (
        lower === 'set-cookie' ||
        lower === 'x-frame-options' ||
        lower === 'strict-transport-security'
      )
        continue;
      if (lower === 'content-security-policy' || lower === 'content-security-policy-report-only') {
        const csp = withoutFrameAncestors(Array.isArray(value) ? value.join('; ') : value);
        if (csp !== undefined) out[lower] = csp;
        continue;
      }
      if (lower === 'location') {
        out[lower] = this.rewriteLocation(Array.isArray(value) ? (value[0] ?? '') : value, routed);
        continue;
      }
      out[lower] = value;
    }
    const type = String(upstream.headers['content-type'] ?? '').toLowerCase();
    const isHtml = type.startsWith('text/html');
    if (isHtml && routed.viaPrefix) {
      out['set-cookie'] =
        `${this.cookieName()}=${this.sessionToken}; Path=/; HttpOnly; SameSite=Lax`;
    }
    const injectable =
      this.bridge &&
      routed.viaPrefix &&
      isHtml &&
      req.method !== 'HEAD' &&
      upstream.headers['content-encoding'] === undefined &&
      status >= 200 &&
      status < 300;
    if (injectable) {
      this.relayHtml(res, upstream, status, out);
      return;
    }
    res.writeHead(status, out);
    // Headers go out at once, so an event stream is open before its first event.
    res.flushHeaders();
    res.socket?.setNoDelay(true);
    upstream.on('error', () => res.destroy());
    upstream.pipe(res);
  }

  private relayHtml(
    res: ServerResponse,
    upstream: IncomingMessage,
    status: number,
    headers: Record<string, string | string[]>,
  ): void {
    const chunks: Buffer[] = [];
    let size = 0;
    let overflowed = false;
    upstream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_HTML_BYTES) overflowed = true;
      else chunks.push(chunk);
    });
    upstream.on('error', () => res.destroy());
    upstream.on('end', () => {
      if (overflowed) {
        this.refuse(res, 502, 'The knowledge base page is too large.');
        return;
      }
      const html = injectBridge(Buffer.concat(chunks).toString('utf8'), this.sessionToken);
      headers['content-length'] = String(Buffer.byteLength(html));
      res.writeHead(status, headers);
      res.end(html);
    });
  }

  private rewriteLocation(location: string, routed: Routed): string {
    const target = this.target;
    let resolved: URL;
    try {
      resolved = new URL(location, `${target.origin}${routed.upstreamPath}`);
    } catch {
      return location;
    }
    if (resolved.origin !== new URL(target.origin).origin) return location;
    const base = target.basePath ?? '';
    const suffix = `${resolved.search}${resolved.hash}`;
    if (base === '') return `/${this.sessionToken}${resolved.pathname}${suffix}`;
    if (resolved.pathname === base) return `/${this.sessionToken}/${suffix}`;
    if (resolved.pathname.startsWith(`${base}/`)) {
      return `/${this.sessionToken}${resolved.pathname.slice(base.length)}${suffix}`;
    }
    // Outside the knowledge base on that server: reachable with the cookie only.
    return `${resolved.pathname}${suffix}`;
  }

  // --- Upgrades (websockets) -----------------------------------------------------------------------

  private handleUpgrade(req: IncomingMessage, socket: Socket, head: Buffer): void {
    const deny = (status: string): void => {
      if (socket.writable)
        socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      else socket.destroy();
    };
    if (!this.hostAllowed(req)) return deny('403 Forbidden');
    const routed = this.route(req);
    if (routed === undefined) return deny('403 Forbidden');
    const target = this.target;
    const origin = new URL(target.origin);
    const secure = origin.protocol === 'https:';
    const port = origin.port === '' ? (secure ? 443 : 80) : Number(origin.port);
    const hostname = origin.hostname.replace(/^\[|\]$/g, '');
    const dropped = lowerHeaderNames(target.headers);
    const lines = [
      `${req.method ?? 'GET'} ${routed.upstreamPath} HTTP/1.1`,
      `host: ${origin.host}`,
    ];
    for (let i = 0; i + 1 < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i] ?? '';
      const value = req.rawHeaders[i + 1] ?? '';
      const lower = name.toLowerCase();
      if (DROPPED_REQUEST.has(lower) || dropped.has(lower)) continue;
      lines.push(`${name}: ${value}`);
    }
    for (const [name, value] of Object.entries(target.headers)) lines.push(`${name}: ${value}`);
    const handshake = `${lines.join('\r\n')}\r\n\r\n`;
    const upstream: Socket = secure
      ? tls.connect({ host: hostname, port, servername: hostname })
      : net.connect({ host: hostname, port });
    const connected = secure ? 'secureConnect' : 'connect';
    upstream.once(connected, () => {
      upstream.write(handshake);
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    const end = (): void => {
      upstream.destroy();
      socket.destroy();
    };
    upstream.on('error', () => {
      if (!upstream.pending && socket.writable) end();
      else deny('502 Bad Gateway');
    });
    socket.on('error', end);
    upstream.on('close', end);
    socket.on('close', end);
  }
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function checkTarget(target: KbProxyTarget): KbProxyTarget {
  let url: URL;
  try {
    url = new URL(target.origin);
  } catch {
    throw new Error(`The proxy target ${target.origin} is not a URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('The proxy target must be an http or https address.');
  }
  const carriesCredentials = Object.keys(target.headers).length > 0;
  if (carriesCredentials && !KbServers.mayCarryToken(`${url.protocol}//${url.host}`)) {
    throw new Error(
      'A token must not travel over plain http; use an https address (http is accepted for localhost only).',
    );
  }
  const base = target.basePath ?? '';
  if (base !== '' && !base.startsWith('/'))
    throw new Error('The proxy target path must start with a slash.');
  return {
    origin: `${url.protocol}//${url.host}`,
    basePath: base.replace(/\/+$/, ''),
    headers: target.headers,
  };
}

/** `html` with the bridge script tag added: before `</head>`, else before the first script, else first. */
export function injectBridge(html: string, token: string): string {
  const tag = `<script src="/${token}/__acadus/bridge.js"></script>`;
  const head = /<\/head\s*>/i.exec(html);
  if (head) return html.slice(0, head.index) + tag + html.slice(head.index);
  const script = /<script[\s>]/i.exec(html);
  if (script) return html.slice(0, script.index) + tag + html.slice(script.index);
  return tag + html;
}
