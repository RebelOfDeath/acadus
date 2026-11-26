import * as http from 'node:http';
import {
  Toolbox,
  TOOL_SPECS,
  createWorkspaceResolver,
  registerOpsServices,
  type ToolHandlers,
} from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startMcpHttpServer, type RunningMcpHttpServer } from '../../../src/mcp/McpHttpServer';

export interface HostFixture {
  server: RunningMcpHttpServer;
  token: string;
  env: ReturnType<typeof createTestWorkspace>;
  brave: { on: boolean };
  logs: string[];
  /** A connected SDK client with the right token. */
  client(token?: string): Promise<Client>;
  /** A raw request with chosen headers. */
  raw(options: {
    method?: string;
    path?: string;
    headers?: Record<string, string>;
    body?: string;
  }): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }>;
  close(): Promise<void>;
}

/** The server over a toolbox with `handlers`, on a test workspace, listening on a free port. */
export async function startHostFixture(
  handlers: ToolHandlers,
  options: { preferredPort?: number; token?: string } = {},
): Promise<HostFixture> {
  const env = createTestWorkspace({ registrations: [registerOpsServices] });
  const brave = { on: false };
  const logs: string[] = [];
  const toolbox = new Toolbox({
    specs: TOOL_SPECS,
    handlers,
    resolver: createWorkspaceResolver(
      () => [env.workspace],
      () => undefined,
    ),
    braveMode: () => brave.on,
  });
  const server = await startMcpHttpServer({
    tools: toolbox,
    serverVersion: '0.0.0-test',
    log: (m) => logs.push(m),
    trace: (m) => logs.push(m),
    ...options,
  });
  const clients: Client[] = [];
  return {
    server,
    get token() {
      return server.token();
    },
    env,
    brave,
    logs,
    async client(token = server.token()) {
      const client = new Client({ name: 'test-client', version: '1' });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(server.url), {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }),
      );
      clients.push(client);
      return client;
    },
    raw: ({ method = 'POST', path = '/mcp', headers = {}, body }) =>
      new Promise((resolve, reject) => {
        const request = http.request(
          { host: '127.0.0.1', port: server.port, method, path, headers },
          (response) => {
            const chunks: Buffer[] = [];
            response.on('data', (c: Buffer) => chunks.push(c));
            response.on('error', reject);
            response.on('close', () => {
              if (!response.complete)
                reject(new Error('The connection closed before the response ended.'));
            });
            response.on('end', () =>
              resolve({
                status: response.statusCode ?? 0,
                body: Buffer.concat(chunks).toString('utf8'),
                headers: response.headers,
              }),
            );
          },
        );
        request.on('error', reject);
        if (body !== undefined) request.write(body);
        request.end();
      }),
    async close() {
      await Promise.allSettled(clients.map((c) => c.close()));
      await server.dispose();
    },
  };
}

export const INITIALIZE = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'raw', version: '1' },
  },
});

export const MCP_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};
