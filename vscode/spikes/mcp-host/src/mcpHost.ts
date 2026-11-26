import * as http from 'node:http';
import { randomBytes, timingSafeEqual, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

export interface HostOptions {
  /** Called once per MCP session to register tools on a fresh McpServer. */
  registerTools: (server: McpServer) => void;
  /** Preferred port (for example the one used before a window reload). Falls back to a free port. */
  preferredPort?: number;
  /** Token to reuse across reloads; a random one is made when absent. */
  token?: string;
  /** Sessions with no request for this long (and none running) are closed. Claude Code never sends DELETE. Default 30 minutes. */
  sessionIdleMs?: number;
  /**
   * stateless: a fresh McpServer and transport per POST, no session ids, GET answers 405. Nothing to leak or to lose on a
   * window reload, and building 76 tools costs about 1 ms. stateful: one session per client with its own SSE stream.
   */
  mode?: 'stateless' | 'stateful';
  log?: (message: string) => void;
}

export interface RunningHost {
  readonly port: number;
  readonly token: string;
  readonly url: string;
  /** The preferred port was taken and a random one was used instead. */
  readonly portFellBack: boolean;
  sessionCount(): number;
  dispose(): Promise<void>;
}

interface Session {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  lastActivity: number;
  /** POST requests still being answered (a tool call waiting on a confirmation modal can take minutes). */
  inFlight: number;
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

function tokenMatches(header: string | undefined, token: string): boolean {
  if (!header) return false;
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return false;
  const given = Buffer.from(match[1]!);
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', onError);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

/**
 * One MCP server per extension host. Stateful Streamable HTTP: every `initialize` makes a session with its own
 * McpServer and transport (the SDK's pattern), so several clients (VS Code, Claude Code, Codex) can be connected
 * at once and each can receive notifications.
 */
export async function startMcpHost(options: HostOptions): Promise<RunningHost> {
  const log = options.log ?? (() => {});
  const token = options.token ?? newToken();
  const mode = options.mode ?? 'stateless';
  const sessions = new Map<string, Session>();
  let boundPort = 0;

  const httpServer = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      log(`request failed: ${error instanceof Error ? error.stack : String(error)}`);
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null }));
      } else {
        res.end();
      }
    });
  });
  httpServer.keepAliveTimeout = 5_000;

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const fail = (status: number, message: string) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }));
    };
    log(`${req.method} ${req.url} auth=${tokenMatches(req.headers.authorization, token)} origin=${req.headers.origin ?? '-'} host=${req.headers.host} ua=${String(req.headers['user-agent'] ?? '-').slice(0, 50)} session=${req.headers['mcp-session-id'] ?? '-'}`);
    // DNS rebinding and cross-site requests: a browser always sends Origin on cross-origin fetches, MCP clients do not.
    if (req.headers.origin !== undefined) return fail(403, 'Origin not allowed');
    const host = req.headers.host ?? '';
    if (host !== `127.0.0.1:${boundPort}` && host !== `localhost:${boundPort}`) return fail(403, 'Host not allowed');
    if (!tokenMatches(req.headers.authorization, token)) {
      res.writeHead(401, { 'www-authenticate': 'Bearer realm="acadus"', 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized' }, id: null }));
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/mcp') return fail(404, 'Not found');

    const sessionId = req.headers['mcp-session-id'];
    const existing = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
    if (existing) {
      existing.lastActivity = Date.now();
      if (req.method === 'POST') {
        existing.inFlight++;
        res.on('close', () => { existing.inFlight--; existing.lastActivity = Date.now(); });
      }
    }

    if (mode === 'stateless') {
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST' });
        res.end();
        return;
      }
      const body = await readJson(req);
      log(`  rpc ${(Array.isArray(body) ? body : [body]).map((m) => (m as { method?: string } | undefined)?.method ?? '?').join(',')}`);
      const server = new McpServer({ name: 'acadus-spike', version: '0.0.1' });
      options.registerTools(server);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => { void transport.close(); void server.close(); });
      await server.connect(transport);
      return transport.handleRequest(req, res, body);
    }

    if (req.method === 'POST') {
      const body = await readJson(req);
      if (existing) return existing.transport.handleRequest(req, res, body);
      if (sessionId === undefined && isInitialize(body)) {
        const server = new McpServer({ name: 'acadus-spike', version: '0.0.1' });
        options.registerTools(server);
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => {
            sessions.set(id, { transport, server, lastActivity: Date.now(), inFlight: 0 });
            log(`session ${id} opened (${sessions.size} open)`);
          }
        });
        transport.onclose = () => {
          if (transport.sessionId && sessions.delete(transport.sessionId)) {
            log(`session ${transport.sessionId} closed (${sessions.size} open)`);
          }
        };
        await server.connect(transport);
        return transport.handleRequest(req, res, body);
      }
      return fail(sessionId === undefined ? 400 : 404, sessionId === undefined ? 'Missing session' : 'Unknown session');
    }
    if (req.method === 'GET' || req.method === 'DELETE') {
      if (!existing) return fail(404, 'Unknown session');
      return existing.transport.handleRequest(req, res);
    }
    res.writeHead(405, { allow: 'GET, POST, DELETE' });
    res.end();
  }

  const idleMs = options.sessionIdleMs ?? 30 * 60_000;
  const reaper = setInterval(() => {
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (session.inFlight === 0 && now - session.lastActivity > idleMs) {
        sessions.delete(id);
        log(`session ${id} idle for ${Math.round((now - session.lastActivity) / 1000)} s, closing (${sessions.size} open)`);
        void session.server.close();
      }
    }
  }, Math.min(60_000, Math.max(250, idleMs / 4)));
  reaper.unref();

  let portFellBack = false;
  try {
    boundPort = await listen(httpServer, options.preferredPort ?? 0);
  } catch (error) {
    if (options.preferredPort !== undefined && (error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      portFellBack = true;
      boundPort = await listen(httpServer, 0);
    } else {
      throw error;
    }
  }
  log(`listening on 127.0.0.1:${boundPort}${portFellBack ? ' (preferred port was taken)' : ''}`);

  return {
    port: boundPort,
    token,
    url: `http://127.0.0.1:${boundPort}/mcp`,
    portFellBack,
    sessionCount: () => sessions.size,
    async dispose() {
      clearInterval(reaper);
      const open = [...sessions.values()];
      sessions.clear();
      await Promise.allSettled(open.map((s) => s.server.close()));
      httpServer.closeAllConnections();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      log('stopped');
    }
  };
}

function isInitialize(body: unknown): boolean {
  const first = Array.isArray(body) ? body[0] : body;
  return typeof first === 'object' && first !== null && (first as { method?: unknown }).method === 'initialize';
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 4 * 1024 * 1024) throw new Error('Request body too large');
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text.length === 0 ? undefined : JSON.parse(text);
}
