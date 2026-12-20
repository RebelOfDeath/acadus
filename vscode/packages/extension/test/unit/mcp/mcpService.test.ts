import { afterEach, describe, expect, it } from 'vitest';
import { McpEndpointImpl } from '@acadus/core';
import { McpService, type McpStorage } from '../../../src/mcp/McpService';
import { startMcpHttpServer } from '../../../src/mcp/McpHttpServer';
import { MCP_HEADERS, INITIALIZE } from './support';
import * as http from 'node:http';

function memoryStorage(initial: { port?: number; token?: string } = {}): McpStorage & {
  stored: { port?: number; token?: string };
} {
  const stored = { ...initial };
  return {
    stored,
    port: () => stored.port,
    setPort: async (p) => void (stored.port = p),
    token: async () => stored.token,
    setToken: async (t) => void (stored.token = t),
  };
}

function setup(storage = memoryStorage()) {
  const endpoint = new McpEndpointImpl();
  const terminal: { url?: string; token?: string; cleared: number } = { cleared: 0 };
  const logs: string[] = [];
  const service = new McpService({
    tools: { list: () => [], call: async () => ({ text: '', isError: false }) },
    storage,
    endpoint,
    terminals: {
      apply: (url, token) => {
        terminal.url = url;
        terminal.token = token;
      },
      clear: () => void terminal.cleared++,
    },
    serverVersion: '0.0.0',
    log: { info: (m) => logs.push(m), warn: (m) => logs.push(`WARN ${m}`) },
  });
  return { service, endpoint, terminal, logs, storage };
}

function post(port: number, token: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/mcp',
        headers: { ...MCP_HEADERS, authorization: `Bearer ${token}` },
      },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode ?? 0));
      },
    );
    request.on('error', reject);
    request.end(INITIALIZE);
  });
}

let current: ReturnType<typeof setup> | undefined;
afterEach(async () => {
  await current?.service.dispose();
  current = undefined;
});

describe('McpService lifecycle (decision L16)', () => {
  it('starts once, stores the port and a new token, publishes the endpoint and sets the terminals', async () => {
    current = setup();
    const { service, endpoint, terminal, storage } = current;
    await Promise.all([service.start(), service.start()]);
    const info = service.info()!;
    expect(info.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    expect(storage.stored.port).toBe(info.port);
    expect(storage.stored.token).toBe(info.token);
    expect(endpoint.current()).toMatchObject({
      url: info.url,
      token: info.token,
      serverName: 'acadus',
    });
    expect(endpoint.environment()).toEqual({
      ACADUS_MCP_TOKEN: info.token,
      ACADUS_MCP_URL: info.url,
    });
    expect(endpoint.serverConfig()?.headers).toEqual({
      Authorization: 'Bearer ${ACADUS_MCP_TOKEN}',
    });
    expect(terminal).toMatchObject({ url: info.url, token: info.token });
    expect(await post(info.port, info.token)).toBe(200);
  });

  it('reuses the stored token and port after a reload', async () => {
    const first = setup();
    await first.service.start();
    const before = first.service.info()!;
    await first.service.dispose();
    current = setup(first.storage);
    await current.service.start();
    const after = current.service.info()!;
    expect(after.token).toBe(before.token);
    expect(after.port).toBe(before.port);
    expect(current.logs.join('\n')).toContain('token reused');
  });

  it('falls back to another port when the stored one is taken', async () => {
    const blocker = await startMcpHttpServer({
      tools: { list: () => [], call: async () => ({ text: '', isError: false }) },
      serverVersion: '0',
    });
    try {
      current = setup(memoryStorage({ port: blocker.port }));
      await current.service.start();
      expect(current.service.info()!.port).not.toBe(blocker.port);
      expect(current.storage.stored.port).toBe(current.service.info()!.port);
      expect(current.logs.join('\n')).toContain('stored port was taken');
    } finally {
      await blocker.dispose();
    }
  });

  it('rotates the token: the old one fails, the new one works, everything is told', async () => {
    current = setup();
    const { service, endpoint, terminal, storage } = current;
    await service.start();
    const old = service.info()!;
    const changes: (string | undefined)[] = [];
    service.onDidChange((info) => changes.push(info?.token));
    const endpointChanges: (string | undefined)[] = [];
    endpoint.onDidChange((info) => endpointChanges.push(info?.token));

    const next = (await service.rotateToken())!;
    expect(next.token).not.toBe(old.token);
    expect(next.generation).toBe(old.generation + 1);
    expect(next.port).toBe(old.port);
    expect(await post(old.port, old.token)).toBe(401);
    expect(await post(next.port, next.token)).toBe(200);
    expect(storage.stored.token).toBe(next.token);
    expect(terminal.token).toBe(next.token);
    expect(changes).toEqual([next.token]);
    expect(endpointChanges).toEqual([next.token]);
  });

  it('remembers which agents said hello, newest first, for the Overview (AGT-34)', async () => {
    current = setup();
    const { service } = current;
    await service.start();
    const info = service.info()!;
    expect(service.recentClients()).toEqual([]);
    const events: number[] = [];
    service.onDidChangeClients(() => events.push(1));
    expect(await post(info.port, info.token)).toBe(200);
    expect(service.recentClients()).toEqual(['raw']);
    expect(events).toHaveLength(1);
    // The same agent again within a minute is not news.
    await post(info.port, info.token);
    expect(events).toHaveLength(1);
    expect(service.recentClients(1_000, Date.now() + 5_000)).toEqual([]);
  });

  it('rotating before the server runs starts it', async () => {
    current = setup();
    expect(current.service.info()).toBeUndefined();
    expect((await current.service.rotateToken())?.url).toBeDefined();
  });

  it('stops on dispose: the endpoint is withdrawn, terminals are cleared, the port is free', async () => {
    current = setup();
    const { service, endpoint, terminal } = current;
    await service.start();
    const port = service.info()!.port;
    await service.dispose();
    expect(endpoint.current()).toBeUndefined();
    expect(terminal.cleared).toBe(1);
    expect(service.info()).toBeUndefined();
    await expect(post(port, 'x')).rejects.toThrow();
    // A later start after dispose does nothing.
    await service.start();
    expect(service.info()).toBeUndefined();
  });

  it('logs a failure to start and stays stopped', async () => {
    const endpoint = new McpEndpointImpl();
    const logs: string[] = [];
    const service = new McpService({
      tools: { list: () => [], call: async () => ({ text: '', isError: false }) },
      storage: memoryStorage(),
      endpoint,
      terminals: { apply: () => undefined, clear: () => undefined },
      serverVersion: '0',
      log: { info: () => undefined, warn: (m) => logs.push(m) },
      startServer: () => Promise.reject(new Error('EACCES')),
    });
    await service.start();
    expect(service.info()).toBeUndefined();
    expect(endpoint.current()).toBeUndefined();
    expect(logs[0]).toContain('could not start: EACCES');
    await service.dispose();
  });

  it('a dispose that races with the start leaves no server behind', async () => {
    current = setup();
    const start = current.service.start();
    await current.service.dispose();
    await start;
    expect(current.service.info()).toBeUndefined();
  });
});
