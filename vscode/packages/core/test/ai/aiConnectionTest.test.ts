import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CancellationTokenSource, NO_OPERATION, SecretKeys, testAiConnection } from '../../src';
import { createAgentTestWorkspace } from '../../src/testing';

describe('Test AI Connection (SET-05)', () => {
  let server: Server;
  let port: number;
  let seen: { path: string; auth: string | undefined; body: string }[];
  let status: number;
  let delayMs: number;

  beforeEach(async () => {
    seen = [];
    status = 200;
    delayMs = 0;
    server = createServer((incoming, response) => {
      const chunks: Buffer[] = [];
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
      incoming.on('end', () => {
        seen.push({
          path: incoming.url ?? '',
          auth: incoming.headers.authorization,
          body: Buffer.concat(chunks).toString('utf8'),
        });
        setTimeout(() => {
          response.statusCode = status;
          response.end('{}');
        }, delayMs);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function configured(key: string | null = 'sk-stored-key-123456') {
    const env = createAgentTestWorkspace();
    await env.platform.settings.update(
      'acadus.ai.http.baseUrl',
      `http://127.0.0.1:${port}/v1/`,
      'user',
    );
    await env.platform.settings.update('acadus.ai.http.model', 'my-model', 'user');
    if (key !== null) await env.platform.secrets.set(SecretKeys.aiApiKey, key);
    return env;
  }

  it('shows OK: HTTP 200 and sends the one-token ping with the stored key', async () => {
    const env = await configured();
    const result = await testAiConnection(env.workspace);
    expect(result).toEqual({ ok: true, message: 'OK: HTTP 200', missing: false });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.path).toBe('/v1/chat/completions');
    expect(seen[0]?.auth).toBe('Bearer sk-stored-key-123456');
    expect(JSON.parse(seen[0]?.body ?? '')).toEqual({
      model: 'my-model',
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 1,
    });
  });

  it('a 401 shows the error', async () => {
    const env = await configured();
    status = 401;
    expect(await testAiConnection(env.workspace)).toEqual({
      ok: false,
      message: 'Error: HTTP 401',
      missing: false,
    });
  });

  it('every non-2xx code is an error and 299 counts as OK', async () => {
    const env = await configured();
    status = 500;
    expect((await testAiConnection(env.workspace)).message).toBe('Error: HTTP 500');
    status = 204;
    expect((await testAiConnection(env.workspace)).message).toBe('OK: HTTP 204');
  });

  it('the key typed in the field wins over the stored key', async () => {
    const env = await configured();
    await testAiConnection(env.workspace, { apiKey: '  sk-typed-key  ' });
    expect(seen[0]?.auth).toBe('Bearer sk-typed-key');
  });

  it('asks for the missing pieces and sends nothing', async () => {
    const noKey = await configured(null);
    expect(await testAiConnection(noKey.workspace)).toEqual({
      ok: false,
      message: 'Please fill in the base URL, model, and API key first.',
      missing: true,
    });
    const nothing = createAgentTestWorkspace();
    const result = await testAiConnection(nothing.workspace, { apiKey: 'sk-x-12345678' });
    expect(result.missing).toBe(true);
    expect(seen).toHaveLength(0);
  });

  it('the model falls back to the bundled default, the endpoint to a conf file', async () => {
    const env = createAgentTestWorkspace();
    env.platform.fs.setFile(
      '/home/tester/.acadus/acadus.conf',
      `acadus.ai.http.base-url = "http://127.0.0.1:${port}/gw"\n`,
    );
    const result = await testAiConnection(env.workspace, { apiKey: 'sk-x-12345678' });
    expect(result.ok).toBe(true);
    expect(seen[0]?.path).toBe('/gw/chat/completions');
    expect((JSON.parse(seen[0]?.body ?? '') as { model: string }).model).toBe('openai/gpt-4o-mini');
  });

  it('an unreachable endpoint is an error that names neither the key nor the URL path', async () => {
    const env = createAgentTestWorkspace();
    await env.platform.settings.update(
      'acadus.ai.http.baseUrl',
      'http://127.0.0.1:1/gw-secret-token-abc/v1',
      'user',
    );
    const result = await testAiConnection(env.workspace, { apiKey: 'sk-secret-key-123456' });
    expect(result.ok).toBe(false);
    expect(result.message.startsWith('Error: ')).toBe(true);
    expect(result.message).not.toContain('gw-secret-token-abc');
    expect(result.message).not.toContain('sk-secret-key-123456');
  });

  it('a slow endpoint ends at the timeout', async () => {
    const env = await configured();
    delayMs = 2_000;
    const result = await testAiConnection(env.workspace, { timeoutMs: 50 });
    expect(result.ok).toBe(false);
    expect(result.message.startsWith('Error: ')).toBe(true);
  });

  it('cancelling the operation stops the request', async () => {
    const env = await configured();
    delayMs = 2_000;
    const source = new CancellationTokenSource();
    const waiting = testAiConnection(env.workspace, {}, { ...NO_OPERATION, token: source.token });
    setTimeout(() => source.cancel(), 30);
    expect((await waiting).ok).toBe(false);
  });

  it('a fetch that throws something else is reported', async () => {
    const env = await configured();
    const result = await testAiConnection(env.workspace, {
      fetch: () => Promise.reject(new Error('boom sk-stored-key-123456')),
    });
    expect(result.message).toBe('Error: boom ***');
  });
});
