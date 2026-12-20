import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Local-server tests with real sockets and timers: a generous per-test limit, no wall-clock upper bounds.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
import { registerConfigServices } from '../../../src/config/register';
import { AgentEngineRegistryKey, AgentServiceKey } from '../../../src/contracts/agents';
import { SecretKeys } from '../../../src/contracts';
import { createAgentRegistration } from '../../../src/agents/register';
import {
  OpenAiCompatibleEngine,
  forgetEndpoints,
  rememberedFormat,
} from '../../../src/agents/openai';
import { CancellationTokenSource } from '../../../src/contracts/cancellation';
import type { AgentEvent, AgentJob, AgentResult } from '../../../src/model/agents';
import { AgentRole } from '../../../src/model/agents';
import { type InMemoryResources, createTestWorkspace, sourceResources } from '../../../src/testing';

/** These tests run an engine against a stand-in program or a local server, never a real model. */
const STAND_IN = { allowRealEngines: true };

/**
 * The openai-compatible engine against a local HTTP server on a free port, so the wire, the retries, the
 * structured-output ladder and the scrubbing run with no real endpoint. Port of `OpenAiCompatibleEngineTest`.
 */

interface Req {
  path: string;
  authorization: string | undefined;
  body: string;
  json: Record<string, unknown> | undefined;
  responseFormat: string | undefined;
  system: string | undefined;
  headers: IncomingMessage['headers'];
}

interface Reply {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
  delayMs?: number;
  /** Write a partial reply and drop the connection. */
  destroy?: boolean;
}

const KEY = 'sk-test-SECRETKEY1234567890';

function completionBody(text: string): string {
  return JSON.stringify({
    choices: [{ message: { role: 'assistant', content: text } }],
    usage: { prompt_tokens: 5, completion_tokens: 7 },
  });
}
const ok = (text: string): Reply => ({ body: completionBody(text) });
const error = (status: number, message: string): Reply => ({
  status,
  body: JSON.stringify({ error: { message } }),
});

const SCHEMA = JSON.stringify({
  type: 'object',
  properties: { a: { type: 'integer' } },
  required: ['a'],
  $schema: 'http://json-schema.org/draft-07/schema#',
});

describe('OpenAiCompatibleEngine', () => {
  let server: Server;
  let requests: Req[];
  let handler: (req: Req, n: number) => Reply;
  let port: number;
  let setup: ReturnType<typeof build>;

  function build() {
    const { workspace, platform } = createTestWorkspace({
      platform: { resources: sourceResources() as unknown as InMemoryResources },
      registrations: [
        registerConfigServices,
        createAgentRegistration({
          service: STAND_IN,
          engines: (ws) => [
            new OpenAiCompatibleEngine(ws, { keyProvider: () => KEY, retryDelayMs: 10 }),
          ],
        }),
      ],
    });
    const registry = workspace.get(AgentEngineRegistryKey);
    const engine = registry.find(OpenAiCompatibleEngine.ID) as OpenAiCompatibleEngine;
    return { workspace, platform, engine, agents: workspace.get(AgentServiceKey), registry };
  }

  const base = () => `http://127.0.0.1:${port}/v1`;
  const origin = () => `http://127.0.0.1:${port}`;

  async function configure(baseUrl: string): Promise<void> {
    await setup.platform.settings.update('acadus.ai.http.baseUrl', baseUrl, 'user');
  }

  async function record(): Promise<string> {
    const dir = '/project/.acadus/agent-jobs';
    const texts = await Promise.all(
      setup.platform.fs
        .paths()
        .filter((p) => p.startsWith(dir) && p.endsWith('.json'))
        .map((p) => setup.platform.fs.readText(p)),
    );
    return texts.join('\n');
  }

  beforeEach(async () => {
    requests = [];
    handler = () => ok('fine');
    server = createServer((incoming, response) => {
      const chunks: Buffer[] = [];
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
      incoming.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        let json: Record<string, unknown> | undefined;
        try {
          const parsed: unknown = JSON.parse(body);
          json =
            typeof parsed === 'object' && parsed !== null
              ? (parsed as Record<string, unknown>)
              : undefined;
        } catch {
          json = undefined;
        }
        const messages =
          (json?.['messages'] as { role: string; content: string }[] | undefined) ?? [];
        const format = (json?.['response_format'] as { type?: string } | undefined)?.type;
        const req: Req = {
          path: new URL(incoming.url ?? '/', 'http://x').pathname,
          authorization: incoming.headers.authorization,
          body,
          json,
          responseFormat: format,
          system: messages.find((m) => m.role === 'system')?.content,
          headers: incoming.headers,
        };
        requests.push(req);
        let reply: Reply;
        try {
          reply = handler(req, requests.length);
        } catch (e) {
          reply = { status: 500, body: `handler failed: ${String(e)}` };
        }
        const send = (): void => {
          if (response.destroyed) return;
          if (reply.destroy) {
            response.writeHead(200, {
              'Content-Type': 'application/json',
              'Content-Length': '1000',
            });
            response.write('{"choices":');
            setTimeout(() => response.socket?.destroy(), 5);
            return;
          }
          response.writeHead(reply.status ?? 200, {
            'Content-Type': 'application/json',
            ...reply.headers,
          });
          response.end(reply.body ?? '');
        };
        if (reply.delayMs) setTimeout(send, reply.delayMs);
        else send();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;

    forgetEndpoints();
    setup = build();
    await configure(base());
    await setup.platform.settings.update('acadus.ai.http.model', 'test-model', 'user');
    await setup.platform.settings.update(
      'acadus.agents.roles',
      {
        [AgentRole.REWRITE]: { engine: OpenAiCompatibleEngine.ID },
        [AgentRole.PLAN]: { engine: OpenAiCompatibleEngine.ID },
      },
      'user',
    );
    await setup.platform.secrets.set(SecretKeys.aiApiKey, KEY);
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    forgetEndpoints();
  });

  const rewriteJob = (extra: Partial<AgentJob> = {}): AgentJob => ({
    role: AgentRole.REWRITE,
    kind: 'completion',
    prompt: 'USER',
    systemPrompt: 'SYSTEM',
    ...extra,
  });
  const structured = (extra: Partial<AgentJob> = {}): AgentJob =>
    rewriteJob({ output: { type: 'json-schema', schema: SCHEMA }, ...extra });
  const run = (job: AgentJob): Promise<AgentResult> => setup.agents.run(job);

  // --- success ----------------------------------------------------------------------------------

  it('testTheEngineIsRegisteredForCompletionOnly', () => {
    expect([...setup.engine.capabilities].sort()).toEqual(['completion', 'structured_output']);
    expect(setup.registry.find('openai-compatible')).toBe(setup.engine);
    expect(setup.registry.ids()).toEqual(['openai-compatible']);
  });

  it('testSuccessSendsTheChatRequestAndReturnsTextAndUsage', async () => {
    handler = () => ok('Rewritten.');
    const result = await run(rewriteJob({ limits: { maxOutputTokens: 123 } }));

    expect(result.error ?? '').toBe('');
    expect(result.status).toBe('succeeded');
    expect(result.text).toBe('Rewritten.');
    expect(result.usage?.inputTokens).toBe(5);
    expect(result.usage?.outputTokens).toBe(7);
    expect(requests).toHaveLength(1);
    const req = requests[0] as Req;
    expect(req.path).toBe('/v1/chat/completions');
    expect(req.authorization).toBe(`Bearer ${KEY}`);
    expect(req.json?.['model']).toBe('test-model');
    expect(req.json?.['max_tokens']).toBe(123);
    expect(req.json?.['temperature']).toBe(0.2);
    expect(req.system).toBe('SYSTEM');
    expect((req.json?.['messages'] as { content: string }[])[1]?.content).toBe('USER');
    expect(req.responseFormat, 'a plain text job asks for no format').toBeUndefined();
    expect(await record()).toContain('"engine": "openai-compatible"');
  });

  it('sends unicode prompts unchanged', async () => {
    handler = () => ok('Größe 🧪 项目');
    const prompt = 'Résumé of "naïve" 例 🧪\nline two';
    const result = await run(rewriteJob({ prompt }));
    expect(result.text).toBe('Größe 🧪 项目');
    expect((requests[0]?.json?.['messages'] as { content: string }[])[1]?.content).toBe(prompt);
  });

  it('reads a very large reply', async () => {
    const big = 'x'.repeat(5 * 1024 * 1024);
    handler = () => ok(big);
    const result = await run(rewriteJob());
    expect(result.status).toBe('succeeded');
    expect(result.text).toHaveLength(big.length);
  });

  it('omits the system message when the job has none', async () => {
    await run(rewriteJob({ systemPrompt: null }));
    expect(requests[0]?.system).toBeUndefined();
    expect((requests[0]?.json?.['messages'] as unknown[]).length).toBe(1);
  });

  it('testEventsCarryTextAndUsage', async () => {
    handler = () => ok('Hi.');
    const handle = setup.engine.submit({ ...rewriteJob(), id: 'j1' }, null, setup.workspace);
    await handle.wait({ timeoutMs: 20_000 });
    const events: AgentEvent[] = [];
    handle.addListener((event) => events.push(event));
    expect(events).toContainEqual({ type: 'text', text: 'Hi.' });
    expect(events.some((event) => event.type === 'usage')).toBe(true);
  });

  it('records the cost header', async () => {
    handler = () => ({
      body: completionBody('ok'),
      headers: { 'x-litellm-response-cost': '0.0042' },
    });
    const result = await run(rewriteJob());
    expect(result.usage?.costUsd).toBe(0.0042);
  });

  it('testJobModelBeatsRoleModelBeatsSetting', async () => {
    await setup.platform.settings.update(
      'acadus.agents.roles',
      {
        [AgentRole.REWRITE]: { engine: OpenAiCompatibleEngine.ID },
        [AgentRole.IMPLEMENT]: { engine: OpenAiCompatibleEngine.ID, model: 'role-model' },
      },
      'user',
    );
    await run(rewriteJob({ role: AgentRole.IMPLEMENT }));
    await run(rewriteJob({ role: AgentRole.IMPLEMENT, model: 'job-model' }));
    await run(rewriteJob());
    expect(requests.map((r) => r.json?.['model'])).toEqual([
      'role-model',
      'job-model',
      'test-model',
    ]);
  });

  it('adds the OpenRouter headers only for OpenRouter', async () => {
    await run(rewriteJob());
    expect(requests[0]?.headers['x-title']).toBeUndefined();
  });

  // --- failures ---------------------------------------------------------------------------------

  it('test401NamesTheKeyProblemWithoutTheKey', async () => {
    handler = () => error(401, `Incorrect API key provided: ${KEY}`);
    const result = await run(rewriteJob());

    expect(result.status).toBe('failed');
    expect(result.engineUnavailable).toBe(true);
    expect(result.error).toContain('rejected the API key');
    expect(result.error).toContain('openai-compatible');
    expect(result.error).not.toContain(KEY);
    expect(requests, 'a 401 is not retried').toHaveLength(1);
    expect(await record()).not.toContain(KEY);
  });

  it('testRateLimitIsRetriedAndThenSucceeds', async () => {
    handler = (_req, n) =>
      n < 3 ? { status: 429, body: '{}', headers: { 'Retry-After': '0' } } : ok('after retries');
    const result = await run(rewriteJob());
    expect(result.status).toBe('succeeded');
    expect(result.text).toBe('after retries');
    expect(requests).toHaveLength(3);
  });

  it('testRateLimitThatNeverEndsFailsAfterTwoRetries', async () => {
    handler = () => error(429, 'slow down');
    const result = await run(rewriteJob());
    expect(result.status).toBe('failed');
    expect(result.error).toContain('rate limiting');
    expect(requests).toHaveLength(3);
  });

  it('testServerErrorIsRetried', async () => {
    handler = (_req, n) => (n === 1 ? error(503, 'overloaded') : ok('recovered'));
    const result = await run(rewriteJob());
    expect(result.status).toBe('succeeded');
    expect(requests).toHaveLength(2);
  });

  it('testPersistentServerErrorFailsWithItsStatus', async () => {
    handler = () => error(500, 'internal boom');
    const result = await run(rewriteJob());
    expect(result.status).toBe('failed');
    expect(result.error).toContain('HTTP 500');
    expect(result.error).toContain('internal boom');
    expect(requests).toHaveLength(3);
  });

  it('waits for Retry-After before the next try', async () => {
    handler = (_req, n) =>
      n === 1 ? { status: 503, body: '{}', headers: { 'Retry-After': '1' } } : ok('late');
    const started = Date.now();
    const result = await run(rewriteJob());
    expect(result.status).toBe('succeeded');
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
  });

  it('testJobTimeoutEndsTheJobAsTimedOut', async () => {
    handler = () => ({ body: completionBody('late'), delayMs: 3_000 });
    const result = await run(rewriteJob({ limits: { timeoutMs: 300 } }));
    expect(result.status).toBe('timed_out');
  });

  it('testRequestTimeoutWithoutAJobLimitFailsNamingTheEndpoint', async () => {
    setup.engine.defaultTimeoutMs = 300;
    handler = () => ({ body: completionBody('late'), delayMs: 3_000 });
    const result = await run(rewriteJob());
    expect(result.status).toBe('failed');
    expect(result.error).toContain('no reply within');
    expect(result.error).toContain(origin());
  });

  it('testCancellingStopsTheRequest', async () => {
    handler = () => ({ body: completionBody('late'), delayMs: 120_000 });
    const source = new CancellationTokenSource();
    setTimeout(() => source.cancel(), 300);
    // the server holds the reply for 120 s; the job ends as cancelled without waiting for it
    const result = await setup.agents.run(rewriteJob(), {
      progress: { report() {} },
      token: source.token,
    });
    expect(result.status).toBe('cancelled');
  });

  it('cancelling during the pause before a retry ends the job at once', async () => {
    setup.engine.retryDelayMs = 60_000;
    handler = () => error(503, 'overloaded');
    const handle = setup.engine.submit({ ...rewriteJob(), id: 'j2' }, null, setup.workspace);
    while (requests.length === 0) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 50));
    handle.cancel();
    // the retry pause is 60 s; a wait limit far below it still proves the cancel did not wait it out
    const result = await handle.wait({ timeoutMs: 30_000 });
    expect(result.status).toBe('cancelled');
    expect(requests).toHaveLength(1);
  });

  it('testMalformedReplyBodyIsAFailure', async () => {
    handler = () => ({ body: '<html>gateway</html>' });
    const result = await run(rewriteJob());
    expect(result.status).toBe('failed');
    expect(result.error).toContain('not JSON');
  });

  it('an HTML error page keeps the start of the page and no secret', async () => {
    handler = () => ({ status: 502, body: `<html>Bad gateway for ${KEY}</html>` });
    const result = await run(rewriteJob());
    expect(result.status).toBe('failed');
    expect(result.error).toContain('HTTP 502');
    expect(result.error).not.toContain(KEY);
  });

  it('a connection that drops mid reply is a plain failure', async () => {
    handler = () => ({ destroy: true });
    const result = await run(rewriteJob());
    expect(result.status).toBe('failed');
    expect(result.engineUnavailable ?? false).toBe(false);
    expect(result.error).toContain(origin());
  });

  it('testReplyWithoutChoicesOrContentIsAFailure', async () => {
    handler = () => ({ body: '{"choices":[]}' });
    expect((await run(rewriteJob())).error).toContain('without any choice');
    handler = () => ({ body: '{"choices":[{"message":{"content":null,"refusal":"No."}}]}' });
    expect((await run(rewriteJob())).error).toContain('declined: No.');
    handler = () => ({ body: '{"choices":[{"message":{"content":"  "}}]}' });
    expect((await run(rewriteJob())).error).toContain('reply was empty');
  });

  it('testContentGivenAsPartsIsJoined', async () => {
    handler = () => ({
      body: '{"choices":[{"message":{"content":[{"type":"text","text":"A"},{"type":"text","text":"B"}]}}]}',
    });
    expect((await run(rewriteJob())).text).toBe('AB');
  });

  it('testOtherBadRequestsFailWithTheEndpointsMessageAndDoNotStepDown', async () => {
    handler = () => error(400, 'The model `nope` does not exist');
    const result = await run(structured());
    expect(result.status).toBe('failed');
    expect(result.error).toContain('HTTP 400');
    expect(result.error).toContain('does not exist');
    expect(requests).toHaveLength(1);
  });

  it('stops repairing after a bounded number of adjustments', async () => {
    handler = () => error(400, 'response_format temperature max_completion_tokens are all wrong');
    const result = await run(structured({ limits: { maxOutputTokens: 10 } }));
    expect(result.status).toBe('failed');
    expect(requests.length).toBeLessThanOrEqual(7);
    expect(requests.length).toBeGreaterThan(1);
  });

  // --- structured output ------------------------------------------------------------------------

  it('testSchemaJobAsksForJsonSchemaAndTheLayerParsesTheReply', async () => {
    handler = () => ok('{"a": 3}');
    const result = await run(structured());
    expect(result.error ?? '').toBe('');
    expect(result.status).toBe('succeeded');
    expect(result.parsed).toEqual({ a: 3 });
    const format = requests[0]?.json?.['response_format'] as {
      type: string;
      json_schema: { strict: boolean; schema: Record<string, unknown> };
    };
    expect(format.type).toBe('json_schema');
    expect(format.json_schema.strict).toBe(false);
    expect(format.json_schema.schema, 'the $schema keyword is dropped').not.toHaveProperty(
      '$schema',
    );
    expect(requests[0]?.system).toBe('SYSTEM');
  });

  it('testSchemaFallsBackFromJsonSchemaToJsonObjectToPlainTextAndRemembersIt', async () => {
    handler = (req) => {
      switch (req.responseFormat) {
        case 'json_schema':
          return error(
            400,
            'Invalid parameter: response_format of type json_schema is not supported with this model',
          );
        case 'json_object':
          return error(400, "'response_format' json_object is not supported by this endpoint");
        default:
          return ok('Here you go:\n```json\n{"a": 1}\n```');
      }
    };
    const first = await run(structured());

    expect(first.error ?? '').toBe('');
    expect(first.status).toBe('succeeded');
    expect(first.parsed).toEqual({ a: 1 });
    expect(requests.map((r) => r.responseFormat)).toEqual([
      'json_schema',
      'json_object',
      undefined,
    ]);
    expect(
      requests[1]?.system,
      'the schema reaches the model in the prompt once the format is gone',
    ).toContain('JSON Schema');
    expect(requests[2]?.system).toContain('"a"');
    expect(rememberedFormat(base(), 'test-model')).toBe('text');

    const second = await run(structured());
    expect(second.status).toBe('succeeded');
    expect(requests, 'the endpoint is asked once, in the format it accepted').toHaveLength(4);
    expect(requests[3]?.responseFormat).toBeUndefined();
  });

  it('testSchemaStopsAtJsonObjectWhenThatIsAccepted', async () => {
    handler = (req) =>
      req.responseFormat === 'json_schema' ? error(422, 'json_schema unsupported') : ok('{"a":2}');
    const result = await run(structured());
    expect(result.status).toBe('succeeded');
    expect(requests.map((r) => r.responseFormat)).toEqual(['json_schema', 'json_object']);
    expect(rememberedFormat(base(), 'test-model')).toBe('json_object');
  });

  it('testReplyThatBreaksTheSchemaIsInvalidOutput', async () => {
    handler = () => ok('{"a":"three"}');
    expect((await run(structured())).status).toBe('invalid_output');
  });

  it('testMaxTokensIsResentAsMaxCompletionTokensWhenTheModelDemandsIt', async () => {
    handler = (req) =>
      req.json && 'max_tokens' in req.json
        ? error(
            400,
            "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
          )
        : ok('fine');
    const result = await run(rewriteJob({ limits: { maxOutputTokens: 50 } }));
    expect(result.status).toBe('succeeded');
    expect(requests[requests.length - 1]?.json?.['max_completion_tokens']).toBe(50);
  });

  it('testTemperatureIsDroppedWhenTheModelRejectsIt', async () => {
    handler = (req) =>
      req.json && 'temperature' in req.json
        ? error(400, "Unsupported value: 'temperature' does not support 0.2 with this model.")
        : ok('fine');
    const result = await run(rewriteJob());
    expect(result.status).toBe('succeeded');
    expect(requests[requests.length - 1]?.json).not.toHaveProperty('temperature');
  });

  it('uses the temperature of reference.conf (0.2)', async () => {
    await run(rewriteJob());
    expect(requests[0]?.json?.['temperature']).toBe(0.2);
  });

  // --- scrubbing --------------------------------------------------------------------------------

  it('testNoMessageOrRecordHoldsTheKeyOrTheUrlPath', async () => {
    await configure(`${origin()}/gw-secret-token-abc/v1`);
    handler = (req) =>
      error(
        500,
        `upstream failed at ${origin()}${req.path} for ${KEY} (see /gw-secret-token-abc/)`,
      );
    const result = await run(rewriteJob());

    const shown = (result.error ?? '') + (await record());
    expect(result.status).toBe('failed');
    expect(shown).not.toContain(KEY);
    expect(shown).not.toContain('gw-secret-token-abc');
    expect(shown).toContain(origin());
  });

  it('testAnUnreachableEndpointIsReportedWithoutItsPath', async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await configure(`${origin()}/gw-secret-token-abc/v1`);
    const result = await run(rewriteJob());
    expect(result.status).toBe('failed');
    expect(result.engineUnavailable).toBe(true);
    expect(result.error).not.toContain('gw-secret-token-abc');
    expect(result.error).toContain('not reachable');
    server = createServer();
  });

  it('accepts an endpoint with credentials in the URL and never shows them', async () => {
    await configure(`http://user:hunter22pw@127.0.0.1:${port}/gwsecretpath/v1`);
    handler = () => error(500, 'boom hunter22pw');
    const result = await run(rewriteJob());
    expect(result.status).toBe('failed');
    expect(result.error).not.toContain('hunter22pw');
    expect(result.error).not.toContain('gwsecretpath');
    expect(requests[0]?.path).toBe('/gwsecretpath/v1/chat/completions');
  });

  // --- refusals ---------------------------------------------------------------------------------

  it('testAnAgenticJobIsRefusedWithTheReason', async () => {
    await setup.platform.settings.update(
      'acadus.agents.roles',
      { [AgentRole.PLAN]: { engine: OpenAiCompatibleEngine.ID } },
      'user',
    );
    const result = await run({ role: AgentRole.PLAN, kind: 'agentic', prompt: 'do it' });
    expect(result.status).toBe('failed');
    expect(result.error).toContain('openai-compatible');
    expect(result.error).toContain('agentic');
    expect(requests).toHaveLength(0);
  });

  it('refuses an agentic job even when called directly', async () => {
    const handle = setup.engine.submit(
      { role: AgentRole.PLAN, kind: 'agentic', prompt: 'x', id: 'j3' },
      null,
      setup.workspace,
    );
    const result = await handle.wait();
    expect(result.status).toBe('failed');
    expect(result.error).toContain('completion jobs only');
  });

  it('testMissingKeyFailsAsEngineUnavailable', async () => {
    setup.engine.keyProvider = () => null;
    const result = await run(rewriteJob());
    expect(result.engineUnavailable).toBe(true);
    expect(result.error).toContain('API key');
    expect(requests).toHaveLength(0);
  });

  it('a blank key counts as missing', async () => {
    setup.engine.keyProvider = () => '   ';
    const result = await run(rewriteJob());
    expect(result.engineUnavailable).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it('testMissingOrInvalidEndpointFailsAsEngineUnavailable', async () => {
    await configure('');
    expect((await run(rewriteJob())).error).toContain('no endpoint is configured');
    for (const bad of ['ftp://example.org/v1', 'not a url', 'http://']) {
      await configure(bad);
      const result = await run(rewriteJob());
      expect(result.engineUnavailable, bad).toBe(true);
      expect(result.error, bad).toContain('not a valid http or https URL');
    }
    expect(requests).toHaveLength(0);
  });

  it('a blank model setting falls back to the bundled default model', async () => {
    await setup.platform.settings.update('acadus.ai.http.model', '', 'user');
    // reference.conf supplies openai/gpt-4o-mini, so a blank setting still resolves to it.
    const result = await run(rewriteJob());
    expect(result.status).toBe('succeeded');
    expect(requests[0]?.json?.['model']).toBe('openai/gpt-4o-mini');
  });

  // --- check ------------------------------------------------------------------------------------

  it('testCheckAcceptsAnAnsweringEndpoint', async () => {
    handler = (req) => (req.path === '/v1/models' ? { body: '{}' } : { status: 404 });
    const status = await setup.registry.check(OpenAiCompatibleEngine.ID);
    expect(status.available, status.detail).toBe(true);
    expect(requests[0]?.authorization).toBe(`Bearer ${KEY}`);
    expect(status.detail).not.toContain(KEY);
  });

  it('testCheckReportsARejectedKeyAndTolerates404', async () => {
    handler = () => ({ status: 401, body: '{}' });
    const rejected = await setup.registry.check(OpenAiCompatibleEngine.ID);
    expect(rejected.available).toBe(false);
    expect(rejected.detail).toContain('rejected the API key');

    handler = () => ({ status: 404 });
    expect((await setup.registry.check(OpenAiCompatibleEngine.ID)).available).toBe(true);
    handler = () => ({ status: 405 });
    expect((await setup.registry.check(OpenAiCompatibleEngine.ID)).available).toBe(true);
    handler = () => ({ status: 500 });
    const failing = await setup.registry.check(OpenAiCompatibleEngine.ID);
    expect(failing.available).toBe(false);
    expect(failing.detail).toContain('HTTP 500');
  });

  it('testCheckReportsMissingPiecesAndUnreachableEndpoints', async () => {
    setup.engine.keyProvider = () => null;
    expect((await setup.registry.check(OpenAiCompatibleEngine.ID)).detail).toContain('no API key');
    expect((await setup.engine.checkConnection('', KEY)).detail).toContain('no endpoint');
    expect((await setup.engine.checkConnection('ftp://x', KEY)).detail).toContain('not a valid');
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const status = await setup.engine.checkConnection(`${origin()}/gw-secret-token-abc/v1`, KEY);
    expect(status.available).toBe(false);
    expect(status.detail).not.toContain('gw-secret-token-abc');
    expect(status.detail).not.toContain(KEY);
    server = createServer();
  });

  it('checkConnection checks what was typed, not what is saved', async () => {
    handler = () => ({ body: '{}' });
    const status = await setup.engine.checkConnection(`${origin()}/other/v1`, 'typed-key-123');
    expect(status.available).toBe(true);
    expect(requests[0]?.path).toBe('/other/v1/models');
    expect(requests[0]?.authorization).toBe('Bearer typed-key-123');
  });

  it('a check can be cancelled', async () => {
    handler = () => ({ body: '{}', delayMs: 60_000 });
    const source = new CancellationTokenSource();
    setTimeout(() => source.cancel(), 100);
    const status = await setup.engine.check(null, {
      progress: { report() {} },
      token: source.token,
    });
    expect(status.available).toBe(false);
  });
});
