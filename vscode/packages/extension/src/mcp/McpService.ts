import type { Event, McpEndpointInfo } from '@acadus/core';
import {
  startMcpHttpServer,
  newToken,
  type RunningMcpHttpServer,
  type ToolSource,
} from './McpHttpServer';

/** Where the port and token survive a window reload: the port in workspace state, the token in the secret store. */
export interface McpStorage {
  port(): number | undefined;
  setPort(port: number): Promise<void>;
  token(): Promise<string | undefined>;
  setToken(token: string): Promise<void>;
}

/** The variables the integrated terminals of this window get (`ACADUS_MCP_URL`, `ACADUS_MCP_TOKEN`). */
export interface TerminalEnvironment {
  apply(url: string, token: string): void;
  clear(): void;
}

/** Where the running server is published for the agent layer (`McpEndpointImpl.set`). */
export interface EndpointPublisher {
  set(info: { url: string; token: string } | undefined): void;
}

export interface McpServiceDeps {
  tools: ToolSource;
  storage: McpStorage;
  endpoint: EndpointPublisher;
  terminals: TerminalEnvironment;
  serverVersion: string;
  log: { info(message: string): void; warn(message: string): void; trace?(message: string): void };
  /** Replaced in tests. */
  startServer?: typeof startMcpHttpServer;
}

/** What a client needs to reach the running server, and a counter that changes with every rotation. */
export interface McpServiceInfo extends McpEndpointInfo {
  readonly port: number;
  /** Starts at 1 and rises with every token rotation, so VS Code is told the definition changed. */
  readonly generation: number;
}

/**
 * The lifecycle of the window's one MCP server (decision L16): starts once, reuses the stored port when it
 * is free and the stored token, publishes the endpoint for agent jobs, gives integrated terminals their
 * variables, rotates the token on request and stops with the extension host.
 */
export class McpService {
  private server: RunningMcpHttpServer | undefined;
  private starting: Promise<void> | undefined;
  private generation = 1;
  private disposed = false;
  private readonly listeners = new Set<(info: McpServiceInfo | undefined) => void>();
  private readonly clients = new Map<string, number>();
  private readonly clientListeners = new Set<() => void>();

  constructor(private readonly deps: McpServiceDeps) {}

  readonly onDidChange: Event<McpServiceInfo | undefined> = (listener) => {
    const wrapped = (info: McpServiceInfo | undefined): void => void listener(info);
    this.listeners.add(wrapped);
    return { dispose: () => void this.listeners.delete(wrapped) };
  };

  /** Fires when a client says hello that was not seen in the last minute, or a new name appears. */
  readonly onDidChangeClients: Event<void> = (listener) => {
    const wrapped = (): void => void listener();
    this.clientListeners.add(wrapped);
    return { dispose: () => void this.clientListeners.delete(wrapped) };
  };

  /**
   * The names clients gave in `initialize` during the last `maxAgeMs`, newest first. The server is stateless, so
   * this is what is known of "connected": an agent that connected recently.
   */
  recentClients(maxAgeMs = 15 * 60_000, now = Date.now()): string[] {
    return [...this.clients]
      .filter(([, seen]) => now - seen <= maxAgeMs)
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name);
  }

  private noteClient(name: string): void {
    const now = Date.now();
    const previous = this.clients.get(name);
    this.clients.set(name, now);
    if (previous === undefined || now - previous > 60_000) {
      for (const listener of [...this.clientListeners]) listener();
    }
  }

  info(): McpServiceInfo | undefined {
    const server = this.server;
    if (!server) return undefined;
    return {
      url: server.url,
      token: server.token(),
      serverName: 'acadus',
      port: server.port,
      generation: this.generation,
    };
  }

  /** Start the server. Safe to call again: a running or starting server is left alone. A failure is logged and leaves the server stopped. */
  start(): Promise<void> {
    if (this.server || this.disposed) return Promise.resolve();
    this.starting ??= this.doStart().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private async doStart(): Promise<void> {
    const { storage, log } = this.deps;
    try {
      let token = await storage.token();
      const reused = token !== undefined;
      if (token === undefined) {
        token = newToken();
        await storage.setToken(token);
      }
      const server = await (this.deps.startServer ?? startMcpHttpServer)({
        tools: this.deps.tools,
        preferredPort: storage.port(),
        token,
        serverVersion: this.deps.serverVersion,
        log: (message) => log.info(message),
        trace: (line) => log.trace?.(line),
        onClient: (name) => this.noteClient(name),
      });
      if (this.disposed) {
        await server.dispose();
        return;
      }
      this.server = server;
      await storage.setPort(server.port);
      log.info(
        `MCP server ready on port ${server.port}${reused ? ' (token reused)' : ''}${server.portFellBack ? ', the stored port was taken' : ''}.`,
      );
      this.publish();
    } catch (error) {
      log.warn(
        `The MCP server could not start: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** A new token: stored, in force at once, published, and set in the terminals. Agents with the old one get 401 until they connect again. */
  async rotateToken(): Promise<McpServiceInfo | undefined> {
    await this.start();
    const server = this.server;
    if (!server) return undefined;
    const token = newToken();
    await this.deps.storage.setToken(token);
    server.setToken(token);
    this.generation += 1;
    this.publish();
    this.deps.log.info('The MCP token was rotated.');
    return this.info();
  }

  private publish(): void {
    const info = this.info();
    if (!info) return;
    this.deps.endpoint.set({ url: info.url, token: info.token });
    this.deps.terminals.apply(info.url, info.token);
    for (const listener of [...this.listeners]) listener(info);
  }

  /** Stop the server and withdraw the endpoint. */
  dispose(): Promise<void> {
    this.disposed = true;
    const server = this.server;
    this.server = undefined;
    this.deps.endpoint.set(undefined);
    this.deps.terminals.clear();
    for (const listener of [...this.listeners]) listener(undefined);
    this.listeners.clear();
    this.clientListeners.clear();
    return server ? server.dispose() : Promise.resolve();
  }
}
