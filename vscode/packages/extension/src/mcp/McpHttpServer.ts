import * as http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { ProgressStep } from '@acadus/core';
import type { ToolOutcome, ToolSpec } from '@acadus/core';

/** What the server needs from the tool layer: the table of tools and a way to run one. `Toolbox` has this shape. */
export interface ToolSource {
  list(): readonly ToolSpec[];
  call(
    name: string,
    args: Readonly<Record<string, unknown>> | undefined,
    options?: { signal?: AbortSignal; progress?: (step: ProgressStep) => void },
  ): Promise<ToolOutcome>;
}

export interface McpHttpServerOptions {
  tools: ToolSource;
  /** Reuse this port when it is free (for example the one used before a window reload); a free port is chosen otherwise. */
  preferredPort?: number | undefined;
  /** The bearer token. A random one is made when absent. */
  token?: string | undefined;
  /** Shown to clients in the `initialize` answer. */
  serverVersion: string;
  log?: ((message: string) => void) | undefined;
  /** Called for every request with the method, path, answer and the JSON-RPC methods it carried. For diagnosing a client. */
  trace?: ((line: string) => void) | undefined;
  /** Called with the name a client gives in its `initialize` request, so the Overview can say which agents use the server. */
  onClient?: ((name: string) => void) | undefined;
}

export interface RunningMcpHttpServer {
  readonly port: number;
  readonly url: string;
  /** The preferred port was taken and another one was used. */
  readonly portFellBack: boolean;
  /** The token in force now. */
  token(): string;
  /** Replace the token. Requests with the old one fail from now on. */
  setToken(token: string): void;
  /** Stop listening and close every connection, calls in flight included. */
  dispose(): Promise<void>;
}

/** 32 random bytes, base64url. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Whether an `Authorization` header carries `token` as a bearer token. The comparison takes the same time for any wrong value of the same length. */
export function tokenMatches(header: string | undefined, token: string): boolean {
  if (header === undefined) return false;
  const match = /^Bearer (.+)$/.exec(header);
  if (!match?.[1]) return false;
  const given = Buffer.from(match[1]);
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', onError);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

/** A tool call that is being answered, so a later `notifications/cancelled` POST can stop it (stateless mode has no session to route it). */
interface InFlightCall {
  readonly id: string | number;
  readonly transport: {
    onmessage?: ((message: never) => void) | undefined;
    close(): Promise<void>;
  };
}

function jsonRpcMessages(body: unknown): { id?: unknown; method?: unknown; params?: unknown }[] {
  const items = Array.isArray(body) ? (body as unknown[]) : [body];
  return items.filter(
    (m): m is { id?: unknown; method?: unknown; params?: unknown } =>
      typeof m === 'object' && m !== null,
  );
}

const MAX_BODY_BYTES = 4 * 1024 * 1024;

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLarge();
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text.length === 0 ? undefined : (JSON.parse(text) as unknown);
}

class BodyTooLarge extends Error {
  constructor() {
    super('Request body too large');
  }
}

/**
 * The MCP server of the extension (decision L16): Streamable HTTP at `/mcp` on 127.0.0.1, stateless (a fresh
 * protocol server and transport for every POST, no session ids, GET and DELETE answer 405), with a bearer
 * token on every request and checks of `Origin` and `Host` against browsers and DNS rebinding.
 *
 * The MCP SDK is imported on first use so the extension's activation does not pay for it.
 */
export async function startMcpHttpServer(
  options: McpHttpServerOptions,
): Promise<RunningMcpHttpServer> {
  const log = options.log ?? (() => undefined);
  let token = options.token ?? newToken();
  let boundPort = 0;
  const inFlight = new Set<InFlightCall>();
  const { createProtocolServer } = await import('./protocol');
  const { StreamableHTTPServerTransport } =
    await import('@modelcontextprotocol/sdk/server/streamableHttp.js');

  const reply = (res: http.ServerResponse, status: number, code: number, message: string): void => {
    if (res.headersSent) return;
    // The client may already be gone, or still sending a body this server stopped reading (413): writing
    // then fails with EPIPE or ECONNRESET, which would otherwise be an unhandled 'error' event.
    res.on('error', (error) => log(`MCP reply ${status} not delivered: ${error.message}`));
    res.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
    res.end(JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null }));
  };

  /**
   * A client that cancels sends `notifications/cancelled` with the id of its request, in a POST of its own, which a
   * stateless server cannot route. The call with that id is stopped here: the cancellation is handed to the
   * protocol server that runs it (its handler sees the abort) and its response stream is closed. With the id in use
   * by two calls at once nothing is cancelled, since the notification does not say which client sent it.
   */
  function cancelCall(params: unknown): void {
    const requestId = (params as { requestId?: unknown } | undefined)?.requestId;
    if (typeof requestId !== 'string' && typeof requestId !== 'number') return;
    const matches = [...inFlight].filter((call) => call.id === requestId);
    if (matches.length !== 1) {
      if (matches.length > 1)
        log(`cancel of request ${String(requestId)} ignored: several calls use that id`);
      return;
    }
    const [call] = matches;
    if (!call) return;
    inFlight.delete(call);
    call.transport.onmessage?.({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId, reason: 'The client cancelled the request.' },
    } as never);
    void call.transport.close();
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (options.trace) {
      const trace = options.trace;
      const started = Date.now();
      res.on('close', () =>
        trace(
          `${req.method} ${req.url} -> ${res.statusCode} in ${Date.now() - started} ms (user agent: ${String(req.headers['user-agent'] ?? 'none')})`,
        ),
      );
    }
    // A browser sends Origin on every cross-origin request, an MCP client never does.
    if (req.headers.origin !== undefined) return reply(res, 403, -32000, 'Origin not allowed');
    const host = req.headers.host ?? '';
    if (host !== `127.0.0.1:${boundPort}` && host !== `localhost:${boundPort}`) {
      return reply(res, 403, -32000, 'Host not allowed');
    }
    if (!tokenMatches(req.headers.authorization, token)) {
      res.writeHead(401, {
        'www-authenticate': 'Bearer realm="acadus"',
        'content-type': 'application/json',
      });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32001, message: 'Unauthorized' },
          id: null,
        }),
      );
      return;
    }
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (pathname !== '/mcp') return reply(res, 404, -32000, 'Not found');
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' });
      res.end();
      return;
    }
    let body: unknown;
    try {
      body = await readJson(req);
    } catch (error) {
      if (error instanceof BodyTooLarge) return reply(res, 413, -32000, error.message);
      return reply(res, 400, -32700, 'Parse error');
    }
    const server = createProtocolServer(options.tools, options.serverVersion, log);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    const calls: InFlightCall[] = [];
    for (const message of jsonRpcMessages(body)) {
      if (
        message.method === 'tools/call' &&
        (typeof message.id === 'string' || typeof message.id === 'number')
      ) {
        calls.push({
          id: message.id,
          transport: transport,
        });
      }
      if (message.method === 'notifications/cancelled') cancelCall(message.params);
      if (message.method === 'initialize') {
        const info = (message.params as { clientInfo?: { name?: unknown } } | undefined)
          ?.clientInfo;
        if (typeof info?.name === 'string' && info.name.trim() !== '')
          options.onClient?.(info.name.trim());
      }
    }
    for (const call of calls) inFlight.add(call);
    res.on('close', () => {
      for (const call of calls) inFlight.delete(call);
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  const httpServer = http.createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      log(
        `request failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
      if (!res.headersSent) reply(res, 500, -32603, 'Internal error');
      else res.end();
    });
  });
  httpServer.keepAliveTimeout = 5_000;

  let disposing: Promise<void> | undefined;
  let portFellBack = false;
  try {
    boundPort = await listen(httpServer, options.preferredPort ?? 0);
  } catch (error) {
    if (
      options.preferredPort !== undefined &&
      (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
    ) {
      portFellBack = true;
      boundPort = await listen(httpServer, 0);
    } else {
      throw error;
    }
  }
  log(
    `MCP server listening on 127.0.0.1:${boundPort}${portFellBack ? ' (the preferred port was taken)' : ''}`,
  );

  return {
    port: boundPort,
    url: `http://127.0.0.1:${boundPort}/mcp`,
    portFellBack,
    token: () => token,
    setToken(next) {
      token = next;
    },
    dispose() {
      disposing ??= (async () => {
        httpServer.closeAllConnections();
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
        log('MCP server stopped');
      })();
      return disposing;
    },
  };
}
