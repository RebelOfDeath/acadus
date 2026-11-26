/**
 * What may be shown of an endpoint and its key. A base URL can hold a secret (a gateway may put a token in
 * the path), so nothing the engine puts in a message, an event or a job record shows more than the scheme,
 * host and port. The same rules as `public_endpoint` and `scrub_url` in acadus-kb. Kotlin: `EndpointScrub`.
 *
 * The Kotlin code reads URLs with `java.net.URI`. The parser below follows the same split into scheme,
 * authority (user info, host, port), path and query, and keeps an explicit default port (`:443`) as written,
 * which the WHATWG `URL` class drops.
 */

const PLAIN_SEGMENT = /^(v\d+(beta\d*)?|openai|anthropic|api|chat|completions|messages|models)$/i;
const KEY_SHAPE = /sk-[A-Za-z0-9_-]{8,}/g;
const ILLEGAL = /[\s"<>\\^`{|}]/;
const URL_SHAPE = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/;
const HOST_SHAPE = /^(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9._~-]+)$/;

/** A URL split the way `java.net.URI` splits it. */
export interface ParsedEndpoint {
  scheme: string;
  /** Without the brackets of an IPv6 literal being removed: `[::1]`. */
  host: string;
  /** `null` when the URL names none. */
  port: number | null;
  /** Everything before the first `:` of the user info, or `null`. */
  userInfo: string | null;
  rawPath: string;
  rawQuery: string | null;
}

/** The parts of `url`, or `null` when it is not an absolute URL with a scheme and a host. */
export function parseEndpoint(url: string): ParsedEndpoint | null {
  const text = url.trim();
  if (text === '' || ILLEGAL.test(text)) return null;
  const match = URL_SHAPE.exec(text);
  if (!match) return null;
  const [, scheme = '', authority = '', rawPath = '', rawQuery] = match;
  let userInfo: string | null = null;
  let hostPort = authority;
  const at = authority.lastIndexOf('@');
  if (at >= 0) {
    userInfo = authority.slice(0, at);
    hostPort = authority.slice(at + 1);
  }
  let host = hostPort;
  let port: number | null = null;
  const portMatch = /^(.*):(\d*)$/.exec(hostPort);
  if (portMatch && !(hostPort.startsWith('[') && !hostPort.includes(']:'))) {
    host = portMatch[1] ?? '';
    const digits = portMatch[2] ?? '';
    port = digits === '' ? null : Number(digits);
  }
  if (host === '' || !HOST_SHAPE.test(host)) return null;
  return { scheme, host, port, userInfo, rawPath, rawQuery: rawQuery ?? null };
}

/** `scheme://host[:port]` of `url`, or `(no endpoint)` when it has no scheme and host. */
export function publicEndpoint(url: string): string {
  const parsed = parseEndpoint(url);
  if (!parsed) return '(no endpoint)';
  const shown =
    parsed.host.includes(':') && !parsed.host.startsWith('[') ? `[${parsed.host}]` : parsed.host;
  return `${parsed.scheme}://${shown}${parsed.port !== null && parsed.port > 0 ? `:${parsed.port}` : ''}`;
}

function trimEndSlash(text: string): string {
  return text.replace(/\/+$/, '');
}

function replaceAll(text: string, piece: string, replacement: string): string {
  return text.split(piece).join(replacement);
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** `text` with every URL in `urls`, its path segments, query and password replaced. */
export function scrubUrl(text: string, ...urls: string[]): string {
  let result = text;
  for (const raw of urls) {
    const url = raw.trim();
    if (url === '') continue;
    const parsed = parseEndpoint(url);
    const pieces = new Set<string>([url, trimEndSlash(url)]);
    if (parsed) {
      for (const segment of parsed.rawPath.split('/')) {
        if (segment.length >= 4 && !PLAIN_SEGMENT.test(segment)) pieces.add(segment);
      }
      const query = parsed.rawQuery ?? '';
      if (query.length >= 4) pieces.add(query);
      for (const pair of query.split('&')) {
        const eq = pair.indexOf('=');
        const value = eq >= 0 ? pair.slice(eq + 1) : '';
        if (value.length >= 4) {
          pieces.add(value);
          pieces.add(decode(value));
        }
      }
      const colon = parsed.userInfo?.indexOf(':') ?? -1;
      if (parsed.userInfo !== null && colon >= 0) {
        const password = parsed.userInfo.slice(colon + 1);
        if (password.length >= 4) pieces.add(password);
      }
    }
    const shown = publicEndpoint(url);
    const ordered = [...pieces].filter((piece) => piece !== '').sort((a, b) => b.length - a.length);
    for (const piece of ordered) {
      result = replaceAll(
        result,
        piece,
        trimEndSlash(piece) === trimEndSlash(url) ? shown : '[redacted]',
      );
    }
  }
  return result;
}

/** `text` without the endpoint's URL or the `key`, and without anything shaped like an `sk-` key. */
export function cleanText(text: string, baseUrl: string, key: string | null | undefined): string {
  let result = text;
  if (key !== null && key !== undefined && key.trim() !== '')
    result = replaceAll(result, key, '***');
  result = scrubUrl(result, baseUrl);
  return result.replace(KEY_SHAPE, 'sk-[redacted]');
}

export const EndpointScrub = { publicEndpoint, scrubUrl, clean: cleanText, parseEndpoint };
