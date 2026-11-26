import { KbServers } from './KbServers';
import { isObject } from './jsonAccess';

/** A hosted knowledge base as `/api/me` lists it, with the signed-in person's role. Kotlin: `KbServerKb`. */
export interface KbServerKb {
  readonly slug: string;
  readonly name: string;
  readonly kind: string;
  readonly role: string;
}

/** Who a token signs in as, and what it can read. Kotlin: `KbServerMe`. */
export interface KbServerMe {
  readonly email: string;
  readonly name: string;
  readonly admin: boolean;
  readonly version: string | undefined;
  readonly readOnly: boolean;
  readonly kbScoped: boolean;
  readonly kbs: readonly KbServerKb[];
}

/** The outcome of a call to an org server. None of the messages ever contain the token. */
export type KbServerResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  /** 401: the token is unknown, revoked, or expired (the server does not say which). */
  | { readonly kind: 'rejected'; readonly message: string }
  /** No answer: DNS, connection, TLS, or timeout. */
  | { readonly kind: 'unreachable'; readonly message: string }
  /** Any other answer. `status` is 0 for a problem found before anything was sent. */
  | { readonly kind: 'failed'; readonly status: number; readonly message: string };

/** The text to show the user when the call did not succeed; `undefined` for success. */
export function serverResultProblem<T>(result: KbServerResult<T>): string | undefined {
  return result.kind === 'ok' ? undefined : result.message;
}

export interface KbServerClientOptions {
  /** Replaced in tests; the default is the global `fetch`. */
  fetch?: typeof fetch;
  /** Whole-request limit, in milliseconds. Default 20 s (the Kotlin client had 10 s to connect and 20 s per request). */
  timeoutMs?: number;
}

/** What a thrown `fetch` error is called in a message: Node wraps the system error in `cause`. */
function describeNetworkError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as Error & { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const code = (cause as Error & { code?: string }).code;
    return `${code ?? cause.name}${cause.message ? `: ${cause.message}` : ''}`;
  }
  return `${error.name}${error.message ? `: ${error.message}` : ''}`;
}

function strictString(value: unknown, fallback: string): string | undefined {
  if (value === undefined) return fallback;
  return typeof value === 'string' ? value : undefined;
}

function strictBoolean(value: unknown, fallback: boolean): boolean | undefined {
  if (value === undefined) return fallback;
  return typeof value === 'boolean' ? value : undefined;
}

/**
 * Reads the body of `/api/me` the way the Kotlin client decodes it: absent keys take their defaults, a key
 * of the wrong kind makes the whole answer "not like an acadus-kb server", unknown keys are ignored.
 */
function decodeMe(body: unknown): { me: KbServerMe; hasEmail: boolean } | undefined {
  if (!isObject(body)) return undefined;
  const email = strictString(body['email'], '');
  const name = strictString(body['name'], '');
  const admin = strictBoolean(body['admin'], false);
  const versionRaw = body['version'];
  if (versionRaw !== undefined && versionRaw !== null && typeof versionRaw !== 'string')
    return undefined;
  const tokenRaw = body['token'];
  if (tokenRaw !== undefined && tokenRaw !== null && !isObject(tokenRaw)) return undefined;
  const kbScoped = strictBoolean(isObject(tokenRaw) ? tokenRaw['kb_scoped'] : undefined, false);
  const readOnly = strictBoolean(isObject(tokenRaw) ? tokenRaw['read_only'] : undefined, false);
  const kbsRaw = body['kbs'];
  if (kbsRaw !== undefined && !Array.isArray(kbsRaw)) return undefined;
  const kbs: KbServerKb[] = [];
  for (const item of kbsRaw ?? []) {
    if (!isObject(item)) return undefined;
    const slug = strictString(item['slug'], '');
    const kbName = strictString(item['name'], '');
    const kind = strictString(item['kind'], '');
    const role = strictString(item['role'], '');
    if (slug === undefined || kbName === undefined || kind === undefined || role === undefined) {
      return undefined;
    }
    if (slug.trim() === '') continue;
    kbs.push({ slug, name: kbName.trim() === '' ? slug : kbName, kind, role });
  }
  if (
    email === undefined ||
    name === undefined ||
    admin === undefined ||
    kbScoped === undefined ||
    readOnly === undefined
  ) {
    return undefined;
  }
  return {
    hasEmail: email.trim() !== '',
    me: {
      email,
      name,
      admin,
      version: typeof versionRaw === 'string' ? versionRaw : undefined,
      readOnly,
      kbScoped,
      kbs,
    },
  };
}

function errorOf(body: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(body);
    const error = isObject(parsed) ? parsed['error'] : undefined;
    return typeof error === 'string' ? error.slice(0, 200) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The few calls the plugin makes to an acadus-kb org server directly (the rest goes through the CLI):
 * `GET /api/me`, which tells the settings page who the token is and which knowledge bases it can read.
 * Redirects are not followed, so a token is never forwarded to another host. Kotlin: `KbServerClient`.
 */
export class KbServerClient {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: KbServerClientOptions = {}) {
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  /** `/api/me` for `serverUrl` with `pat`. */
  async me(serverUrl: string, pat: string): Promise<KbServerResult<KbServerMe>> {
    const server = KbServers.normalize(serverUrl);
    if (server === undefined) {
      return {
        kind: 'failed',
        status: 0,
        message: KbServers.problem(serverUrl) ?? 'That is not a server address.',
      };
    }
    const problem = KbServers.problem(server);
    if (problem !== undefined) return { kind: 'failed', status: 0, message: problem };
    if (pat.trim() === '') {
      return {
        kind: 'rejected',
        message: `No access token is set for ${server}. Create one on the server's My tokens page.`,
      };
    }
    let response: Response;
    let body: string;
    try {
      response = await this.fetchFn(`${server}/api/me`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${pat}`, Accept: 'application/json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      body = await response.text();
    } catch (error) {
      return {
        kind: 'unreachable',
        message: `Could not reach ${server}: ${describeNetworkError(error)}`,
      };
    }
    const status = response.status;
    if (status === 200) return parseMe(body, server);
    if (status === 401) {
      return {
        kind: 'rejected',
        message: `${server} rejected the access token: it may have expired or been revoked. Create a new one on the server's My tokens page and enter it in Settings.`,
      };
    }
    if (status >= 300 && status <= 399) {
      return {
        kind: 'failed',
        status,
        message: `${server} redirected the request (HTTP ${status}). Check the address; it should be the server's own URL.`,
      };
    }
    const detail = errorOf(body);
    return {
      kind: 'failed',
      status,
      message: `${server} answered HTTP ${status}${detail !== undefined ? `: ${detail}` : ''}.`,
    };
  }
}

function parseMe(body: string, server: string): KbServerResult<KbServerMe> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return {
      kind: 'failed',
      status: 200,
      message: `${server} answered, but not like an acadus-kb server.`,
    };
  }
  const decoded = decodeMe(parsed);
  if (decoded === undefined) {
    return {
      kind: 'failed',
      status: 200,
      message: `${server} answered, but not like an acadus-kb server.`,
    };
  }
  if (!decoded.hasEmail) {
    return {
      kind: 'failed',
      status: 200,
      message: `${server} answered, but not like an acadus-kb server (no account in /api/me).`,
    };
  }
  return { kind: 'ok', value: decoded.me };
}
