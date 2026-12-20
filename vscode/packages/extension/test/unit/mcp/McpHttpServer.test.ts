import * as http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { McpError } from '@modelcontextprotocol/sdk/types.js';
import { ToolError, type ToolHandlers } from '@acadus/core';
import { newToken, tokenMatches } from '../../../src/mcp/McpHttpServer';
import { INITIALIZE, MCP_HEADERS, startHostFixture, type HostFixture } from './support';

let f: HostFixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

const text = (result: unknown): string =>
  ((result as { content: { text: string }[] }).content[0] as { text: string }).text;

describe('MCP host: access control (AGT-29)', () => {
  it('answers 401 without a token, with a wrong token and with a token of another length', async () => {
    f = await startHostFixture({});
    const host = `127.0.0.1:${f.server.port}`;
    for (const authorization of [undefined, 'Bearer nope', 'Bearer ', 'Basic abc', f.token]) {
      const response = await f.raw({
        headers: { ...MCP_HEADERS, host, ...(authorization ? { authorization } : {}) },
        body: INITIALIZE,
      });
      expect(response.status, String(authorization)).toBe(401);
      expect(response.headers['www-authenticate']).toContain('Bearer');
    }
  });

  it('refuses a request with an Origin header and a non-loopback Host with 403, even with the token', async () => {
    f = await startHostFixture({});
    const auth = { authorization: `Bearer ${f.token}` };
    const origin = await f.raw({
      headers: { ...MCP_HEADERS, ...auth, origin: 'http://evil.example' },
      body: INITIALIZE,
    });
    expect(origin.status).toBe(403);
    const host = await f.raw({
      headers: { ...MCP_HEADERS, ...auth, host: 'evil.example' },
      body: INITIALIZE,
    });
    expect(host.status).toBe(403);
    const wrongPort = await f.raw({
      headers: { ...MCP_HEADERS, ...auth, host: '127.0.0.1:1' },
      body: INITIALIZE,
    });
    expect(wrongPort.status).toBe(403);
    const localhost = await f.raw({
      headers: { ...MCP_HEADERS, ...auth, host: `localhost:${f.server.port}` },
      body: INITIALIZE,
    });
    expect(localhost.status).toBe(200);
  });

  it('answers 404 for another path, 405 for GET and DELETE, 400 for a body that is not JSON', async () => {
    f = await startHostFixture({});
    const headers = { ...MCP_HEADERS, authorization: `Bearer ${f.token}` };
    expect((await f.raw({ path: '/other', headers, body: INITIALIZE })).status).toBe(404);
    for (const method of ['GET', 'DELETE']) {
      const response = await f.raw({ method, headers });
      expect(response.status).toBe(405);
      expect(response.headers.allow).toBe('POST');
    }
    expect((await f.raw({ headers, body: '{not json' })).status).toBe(400);
  });

  it('refuses a body above the limit with 413', async () => {
    f = await startHostFixture({});
    const headers = { ...MCP_HEADERS, authorization: `Bearer ${f.token}` };
    const big = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'ping',
      pad: 'x'.repeat(5 * 1024 * 1024),
    });
    const response = await f.raw({ headers, body: big }).catch(() => ({ status: 413 }));
    expect(response.status).toBe(413);
  });

  it('a rotated token takes effect at once and the old one stops working', async () => {
    f = await startHostFixture({});
    const old = f.token;
    const next = newToken();
    f.server.setToken(next);
    const headers = (token: string) => ({ ...MCP_HEADERS, authorization: `Bearer ${token}` });
    expect((await f.raw({ headers: headers(old), body: INITIALIZE })).status).toBe(401);
    expect((await f.raw({ headers: headers(next), body: INITIALIZE })).status).toBe(200);
  });

  it('tokenMatches compares exact bearer values', () => {
    expect(tokenMatches('Bearer abc', 'abc')).toBe(true);
    expect(tokenMatches('Bearer abc ', 'abc')).toBe(false);
    expect(tokenMatches('bearer abc', 'abc')).toBe(false);
    expect(tokenMatches(undefined, 'abc')).toBe(false);
    expect(newToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('uses the preferred port when it is free and falls back when it is taken', async () => {
    f = await startHostFixture({});
    const taken = f.server.port;
    const second = await startHostFixture({}, { preferredPort: taken });
    expect(second.server.portFellBack).toBe(true);
    expect(second.server.port).not.toBe(taken);
    await second.close();
    const port = f.server.port;
    await f.close();
    f = await startHostFixture({}, { preferredPort: port });
    expect(f.server.portFellBack).toBe(false);
    expect(f.server.port).toBe(port);
  });
});

describe('MCP host: tools over the SDK client', () => {
  it('connects, lists the 75 tools and calls one without a session id (stateless)', async () => {
    f = await startHostFixture({
      acadus_status: async (ctx) => ({ root: ctx.workspace.root }),
    });
    const client = await f.client();
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(75);
    const result = await client.callTool({ name: 'acadus_status', arguments: {} });
    expect(text(result)).toBe('{"root":"/project"}');
    expect(result.isError).toBeUndefined();
    const raw = await f.raw({
      headers: { ...MCP_HEADERS, authorization: `Bearer ${f.token}` },
      body: INITIALIZE,
    });
    expect(raw.headers['mcp-session-id']).toBeUndefined();
  });

  it('does not connect with a wrong token', async () => {
    f = await startHostFixture({});
    await expect(f.client('wrong')).rejects.toThrow();
  });

  it('returns a ToolError as an error result with its text, and a bug as a failure result', async () => {
    f = await startHostFixture({
      acadus_list_producers: async () => {
        throw new ToolError(
          'This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.',
        );
      },
      acadus_status: async () => {
        throw new Error('boom');
      },
    });
    const client = await f.client();
    const refused = await client.callTool({ name: 'acadus_list_producers', arguments: {} });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('not an Acadus project yet');
    const bug = await client.callTool({ name: 'acadus_status', arguments: {} });
    expect(bug.isError).toBe(true);
    expect(text(bug)).toBe('Acadus failed: boom');
  });

  it('answers an unknown tool and invalid arguments with a protocol error', async () => {
    f = await startHostFixture({ acadus_list_runs: async () => 'x' });
    const client = await f.client();
    await expect(client.callTool({ name: 'acadus_nope', arguments: {} })).rejects.toBeInstanceOf(
      McpError,
    );
    await expect(
      client.callTool({ name: 'acadus_list_runs', arguments: { limit: 'many' } }),
    ).rejects.toThrow(/limit must be an integer/);
    await expect(
      client.callTool({ name: 'acadus_explain_freshness', arguments: {} }),
    ).rejects.toThrow(/producerId' is required/);
  });

  it('fills defaults, so a call with no arguments reaches the handler with them', async () => {
    let seen: unknown;
    f = await startHostFixture({
      acadus_read_run_log: async (_ctx, args) => {
        seen = args;
        return 'log';
      },
    });
    const client = await f.client();
    expect(
      text(await client.callTool({ name: 'acadus_read_run_log', arguments: { runId: 'r' } })),
    ).toBe('log');
    expect(seen).toEqual({ runId: 'r', stream: 'stderr', maxChars: 20000 });
  });

  it('reports a project that no folder contains as an error result', async () => {
    f = await startHostFixture({ acadus_status: async () => 'ok' });
    const client = await f.client();
    const result = await client.callTool({
      name: 'acadus_status',
      arguments: { projectPath: '/elsewhere' },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("No open Acadus project contains '/elsewhere'");
  });

  it('passes progress of long work to a client that asked for it', async () => {
    const handlers: ToolHandlers = {
      acadus_compile_manuscript: (ctx) =>
        ctx.task('Acadus: compiling manuscript', async (operation) => {
          operation.progress.report({ message: 'pdflatex' });
          operation.progress.report({ message: 'biber', detail: 'pass 2' });
          return 'done';
        }),
    };
    f = await startHostFixture(handlers);
    const client = await f.client();
    const seen: string[] = [];
    await client.callTool({ name: 'acadus_compile_manuscript', arguments: {} }, undefined, {
      onprogress: (p) => seen.push(p.message ?? ''),
    });
    expect(seen).toEqual(['pdflatex', 'biber pass 2']);
  });

  it('stops the work when the client aborts a long call', async () => {
    let cancelledAt: number | undefined;
    const started = Date.now();
    const handlers: ToolHandlers = {
      acadus_compile_manuscript: (ctx) =>
        new Promise((resolve) => {
          ctx.operation.token.onCancellationRequested(() => {
            cancelledAt = Date.now() - started;
            resolve('cancelled');
          });
        }),
    };
    f = await startHostFixture(handlers);
    const client = await f.client();
    const controller = new AbortController();
    const call = client.callTool({ name: 'acadus_compile_manuscript', arguments: {} }, undefined, {
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 150);
    await expect(call).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(cancelledAt).toBeDefined();
    expect(cancelledAt!).toBeLessThan(2_000);
  });
});

describe('MCP host: a client that closes its request', () => {
  it('stops the work when the HTTP request is closed, as Claude Code does on cancel', async () => {
    let cancelled = false;
    f = await startHostFixture({
      acadus_compile_manuscript: (ctx) =>
        new Promise((resolve) =>
          ctx.operation.token.onCancellationRequested(() => {
            cancelled = true;
            resolve('x');
          }),
        ),
    });
    const request = http.request({
      host: '127.0.0.1',
      port: f.server.port,
      method: 'POST',
      path: '/mcp',
      headers: { ...MCP_HEADERS, authorization: `Bearer ${f.token}` },
    });
    request.on('error', () => undefined);
    request.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'acadus_compile_manuscript', arguments: {} },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    request.destroy();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(cancelled).toBe(true);
  });

  it('a cancelled notification for an id that nothing runs is harmless', async () => {
    f = await startHostFixture({});
    const response = await f.raw({
      headers: { ...MCP_HEADERS, authorization: `Bearer ${f.token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/cancelled',
        params: { requestId: 99 },
      }),
    });
    expect(response.status).toBe(202);
  });
});

describe('MCP host: confirmations (AGT-24)', () => {
  const regenerate: ToolHandlers = {
    acadus_regenerate: async (ctx) => {
      await ctx.confirm("Acadus: regenerate 'train'", 'An AI agent wants to rerun producer.');
      return { ran: true };
    },
  };

  it('runs after Allow and fails with "The user declined" after Deny', async () => {
    f = await startHostFixture(regenerate);
    const client = await f.client();
    f.env.platform.prompts.willConfirm(true).willConfirm(false);
    const allowed = await client.callTool({ name: 'acadus_regenerate', arguments: {} });
    expect(text(allowed)).toBe('{"ran":true}');
    const denied = await client.callTool({ name: 'acadus_regenerate', arguments: {} });
    expect(denied.isError).toBe(true);
    expect(text(denied)).toBe("The user declined: regenerate 'train'.");
  });

  it('asks nothing in brave mode and the change applies to the next call', async () => {
    f = await startHostFixture(regenerate);
    const client = await f.client();
    f.brave.on = true;
    expect(text(await client.callTool({ name: 'acadus_regenerate', arguments: {} }))).toBe(
      '{"ran":true}',
    );
    expect(f.env.platform.prompts.calls).toHaveLength(0);
    f.brave.on = false;
    f.env.platform.prompts.willConfirm(false);
    expect((await client.callTool({ name: 'acadus_regenerate', arguments: {} })).isError).toBe(
      true,
    );
  });

  it('refuses to run an allowed action when the client gave up while the question was open', async () => {
    let ran = false;
    f = await startHostFixture({
      acadus_regenerate: async (ctx) => {
        await ctx.confirm("Acadus: regenerate 'train'", 'details');
        ran = true;
        return 'ran';
      },
    });
    const client = await f.client();
    const controller = new AbortController();
    // The modal stays open: the client aborts first, the user answers later.
    f.env.platform.prompts.confirm = async () => {
      controller.abort();
      await new Promise((resolve) => setTimeout(resolve, 150));
      return true;
    };
    const call = client.callTool({ name: 'acadus_regenerate', arguments: {} }, undefined, {
      signal: controller.signal,
    });
    await expect(call).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(ran).toBe(false);
    expect(f.logs.join('\n')).not.toContain('failed');
  });
});

describe('MCP host: shutdown', () => {
  it('releases the port on dispose and ends a call in flight', async () => {
    f = await startHostFixture({
      acadus_compile_manuscript: () => new Promise(() => undefined),
    });
    const port = f.server.port;
    const call = f.raw({
      headers: { ...MCP_HEADERS, authorization: `Bearer ${f.token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'acadus_compile_manuscript', arguments: {} },
      }),
    });
    const outcome = call.then(
      () => 'ended',
      () => 'reset',
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    await f.server.dispose();
    expect(['ended', 'reset']).toContain(await outcome);
    const second = await startHostFixture({}, { preferredPort: port });
    expect(second.server.port).toBe(port);
    await second.close();
  });
});
