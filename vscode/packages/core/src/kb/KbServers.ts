/**
 * Where an acadus-kb org server is and which requests may carry a personal access token to it. Pure string
 * handling, so the rules that keep a token from reaching the wrong place can be tested without a browser
 * or a network. Kotlin: `adapters/kb/KbServers.kt`.
 *
 * Addresses are read the way `java.net.URI` reads them (a host name with an underscore has no host, a
 * space makes the address invalid), not the way the WHATWG `URL` does, so both IDEs accept the same text.
 */

const LOOPBACK: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

interface ParsedUri {
  scheme: string;
  /** `undefined` when the authority has no `user@`. An empty `@` gives an empty string. */
  userInfo: string | undefined;
  /** As `URI.getHost()` gives it: IPv6 literals keep their brackets. `undefined` when the authority is no server. */
  host: string | undefined;
  /** `-1` when absent, as in Java. */
  port: number;
  hasQuery: boolean;
  hasFragment: boolean;
}

const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/;
const HOST_LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?';
const HOSTNAME = new RegExp(`^(?:${HOST_LABEL}\\.)*[A-Za-z](?:[A-Za-z0-9-]*[A-Za-z0-9])?\\.?$`);
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const IPV6 = /^\[[0-9A-Fa-f:.]+\]$/;
// Characters Java's URI refuses anywhere: controls, space, and the "unwise" set.
// eslint-disable-next-line no-control-regex
const ILLEGAL = /[\u0000- \u007f"<>\\^`{|}]/;

function parseUri(text: string): ParsedUri | undefined {
  if (ILLEGAL.test(text)) return undefined;
  const scheme = SCHEME.exec(text);
  if (!scheme) return undefined;
  const afterScheme = text.slice(scheme[0].length);
  const hashAt = afterScheme.indexOf('#');
  const beforeFragment = hashAt >= 0 ? afterScheme.slice(0, hashAt) : afterScheme;
  const queryAt = beforeFragment.indexOf('?');
  const hierarchical = queryAt >= 0 ? beforeFragment.slice(0, queryAt) : beforeFragment;
  const result: ParsedUri = {
    scheme: scheme[1] ?? '',
    userInfo: undefined,
    host: undefined,
    port: -1,
    hasQuery: queryAt >= 0,
    hasFragment: hashAt >= 0,
  };
  if (!hierarchical.startsWith('//')) return result;
  const rest = hierarchical.slice(2);
  const slash = rest.indexOf('/');
  const authority = slash >= 0 ? rest.slice(0, slash) : rest;
  let hostPort = authority;
  const at = authority.lastIndexOf('@');
  if (at >= 0) {
    result.userInfo = authority.slice(0, at);
    hostPort = authority.slice(at + 1);
  }
  let host = hostPort;
  let portText: string | undefined;
  if (hostPort.startsWith('[')) {
    const close = hostPort.indexOf(']');
    if (close < 0) return result;
    host = hostPort.slice(0, close + 1);
    const tail = hostPort.slice(close + 1);
    if (tail.length > 0) {
      if (!tail.startsWith(':')) return result;
      portText = tail.slice(1);
    }
  } else {
    const colon = hostPort.lastIndexOf(':');
    if (colon >= 0) {
      host = hostPort.slice(0, colon);
      portText = hostPort.slice(colon + 1);
    }
  }
  if (portText !== undefined) {
    if (portText.length > 0 && !/^\d+$/.test(portText)) return result;
    if (portText.length > 0) result.port = Number(portText);
  }
  if (IPV6.test(host) || IPV4.test(host) || HOSTNAME.test(host)) result.host = host;
  return result;
}

function effectivePort(uri: ParsedUri, scheme: string): number {
  if (uri.port !== -1) return uri.port;
  return scheme === 'https' ? 443 : 80;
}

function trimTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === '/') end--;
  return text.slice(0, end);
}

export const KbServers = {
  /** A server URL as stored and compared: trimmed, no trailing slash. `undefined` when it is not an http(s) URL with a host. */
  normalize(url: string): string | undefined {
    const text = trimTrailingSlashes(url.trim());
    const uri = parseUri(text);
    if (!uri) return undefined;
    const scheme = uri.scheme.toLowerCase();
    if ((scheme !== 'http' && scheme !== 'https') || !uri.host) return undefined;
    if (uri.userInfo !== undefined || uri.hasQuery || uri.hasFragment) return undefined;
    return text;
  },

  /** Why `url` cannot be a server address, or `undefined` when it can. */
  problem(url: string): string | undefined {
    if (url.trim() === '') return "Enter the server's address, for example https://kb.example.org.";
    const normalized = KbServers.normalize(url);
    if (normalized === undefined) {
      return 'The server address must be an http or https URL without credentials, a query, or a fragment.';
    }
    if (!KbServers.mayCarryToken(normalized)) {
      return 'A token must not travel over plain http; use an https address (http is accepted for localhost only).';
    }
    return undefined;
  },

  /** The hosted knowledge base `slug` on `server`: where its web UI, API, MCP, and snapshot live. */
  kbUrl(server: string, slug: string): string {
    return `${trimTrailingSlashes(server)}/kb/${slug}`;
  },

  /** The server and slug of a hosted knowledge base URL (`<server>/kb/<slug>`), or `undefined` for anything else. */
  split(kbUrl: string): { server: string; slug: string } | undefined {
    const text = trimTrailingSlashes(kbUrl.trim());
    const at = text.lastIndexOf('/kb/');
    if (at < 0) return undefined;
    const slug = text.slice(at + 4);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) return undefined;
    const server = KbServers.normalize(text.slice(0, at));
    return server === undefined ? undefined : { server, slug };
  },

  /** `scheme://host[:port]` of `url`, with the scheme and host in lower case; `undefined` when it has none. */
  origin(url: string | undefined | null): string | undefined {
    if (url === undefined || url === null) return undefined;
    const uri = parseUri(url);
    if (!uri) return undefined;
    const scheme = uri.scheme.toLowerCase();
    const host = uri.host?.toLowerCase();
    if (host === undefined) return undefined;
    return uri.port === -1 ? `${scheme}://${host}` : `${scheme}://${host}:${uri.port}`;
  },

  /**
   * Whether `url` is on the same origin as `server`: same scheme, host, and effective port, and no
   * credentials in the URL. A prefix test would accept `https://kb.example.org.evil.test` and
   * `https://kb.example.org@evil.test`; this does not.
   */
  sameOrigin(server: string, url: string | undefined | null): boolean {
    if (url === undefined || url === null) return false;
    const a = parseUri(server);
    const b = parseUri(url);
    if (!a || !b) return false;
    if (b.userInfo !== undefined) return false;
    const schemeA = a.scheme.toLowerCase();
    const schemeB = b.scheme.toLowerCase();
    const hostA = a.host?.toLowerCase();
    const hostB = b.host?.toLowerCase();
    if (hostA === undefined || hostB === undefined) return false;
    return (
      schemeA === schemeB &&
      hostA === hostB &&
      effectivePort(a, schemeA) === effectivePort(b, schemeB)
    );
  },

  /** A token goes over https, or over plain http to the local machine only, as acadus-kb itself requires. */
  mayCarryToken(server: string): boolean {
    const uri = parseUri(server);
    if (!uri) return false;
    const host = uri.host?.toLowerCase();
    if (host === undefined) return false;
    const scheme = uri.scheme.toLowerCase();
    return scheme === 'https' || (scheme === 'http' && LOOPBACK.has(host));
  },

  /** Whether a browser request to `url` should carry the token for `server`: the same origin, and only where a token may travel at all. */
  shouldSendToken(server: string, url: string | undefined | null): boolean {
    return KbServers.mayCarryToken(server) && KbServers.sameOrigin(server, url);
  },

  /**
   * The environment variable that carries a server's token to acadus-kb: `ACADUS_PAT_` plus the host (and a
   * non-default port), upper-cased, so `https://kb.example.org` is `ACADUS_PAT_KB_EXAMPLE_ORG`. It is the
   * `token_env` written into `[[upstreams]]`, so a terminal user can export the same variable.
   */
  tokenEnv(server: string): string {
    const uri = parseUri(server);
    if (!uri || uri.host === undefined) throw new Error(`Not a server address: ${server}`);
    const scheme = uri.scheme;
    const port =
      uri.port === -1 ||
      (scheme === 'https' && uri.port === 443) ||
      (scheme === 'http' && uri.port === 80)
        ? ''
        : `_${uri.port}`;
    const host = uri.host.toUpperCase().replace(/[^A-Z0-9]/g, '_');
    return `ACADUS_PAT_${host}${port}`;
  },
} as const;
