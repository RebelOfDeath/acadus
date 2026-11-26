import { describe, expect, it } from 'vitest';
import { type AgentEvent, type AgentJob, CancellationTokenSource } from '@acadus/core';
import { ManualClock } from '@acadus/core/testing';
import { LanguageModelError } from '../../../src/lm/LanguageModelPort';
import {
  messagesFor,
  unsupportedReason,
  VSCODE_LM_CAPABILITIES,
  VSCODE_LM_ENGINE_ID,
  VsCodeLmEngine,
} from '../../../src/lm/VsCodeLmEngine';
import { FakePort } from './fakePort';

const completion: AgentJob = { role: 'rewrite', kind: 'completion', prompt: 'Rewrite this.' };

function setup() {
  const port = new FakePort();
  const clock = new ManualClock();
  return { port, clock, engine: new VsCodeLmEngine(port, clock) };
}

describe('VsCodeLmEngine', () => {
  it('is called vscode-lm and can only complete and structure replies', () => {
    expect(VSCODE_LM_ENGINE_ID).toBe('vscode-lm');
    expect([...VSCODE_LM_CAPABILITIES].sort()).toEqual(['completion', 'structured_output']);
  });

  describe('check', () => {
    it('reports unavailable with a plain reason when the editor lists no model', async () => {
      const { engine, port } = setup();
      port.models = [];
      const status = await engine.check();
      expect(status.available).toBe(false);
      expect(status.reason).toBe(
        'No language model is available. Sign in to GitHub Copilot or install an extension that provides one.',
      );
      expect(port.requests).toEqual([]);
    });

    it('lists model names and sends nothing', async () => {
      const { engine, port } = setup();
      port.models = [1, 2, 3, 4, 5].map((n) => ({
        id: `m${n}`,
        name: `Model ${n}`,
        vendor: 'v',
        family: 'f',
      }));
      const status = await engine.check();
      expect(status.available).toBe(true);
      expect(status.detail).toBe(
        '5 language models available: Model 1, Model 2, Model 3 and 2 more. Nothing was sent to check.',
      );
      expect(port.requests).toEqual([]);
    });

    it('reports a failure to list as unavailable instead of throwing', async () => {
      const { engine, port } = setup();
      port.listError = new Error('host gone');
      const status = await engine.check();
      expect(status.available).toBe(false);
      expect(status.reason).toContain('host gone');
    });
  });

  describe('refusals', () => {
    it('refuses agentic jobs through a failed result', async () => {
      const { engine, port } = setup();
      const handle = engine.submit(
        { ...completion, kind: 'agentic', role: 'implement' },
        null,
        null,
      );
      const result = await handle.wait();
      expect(result.status).toBe('failed');
      expect(result.error).toBe(
        'The vscode-lm engine runs completion jobs only, and this job cannot run on it because it is an agentic job. Choose another engine for the implement role in the Acadus settings.',
      );
      expect(port.requests).toEqual([]);
    });

    it.each([
      [
        { mcp: [{ type: 'http' as const, name: 'acadus', url: 'http://x' }] },
        'it uses MCP servers',
      ],
      [{ needs: ['claude_code_skills' as const] }, 'it needs the claude code skills capability'],
      [
        { permissions: { profile: 'edit-workspace' as const, allowedTools: [], deniedTools: [] } },
        'it asks to change files or run programs',
      ],
    ])('refuses a completion job that %j', async (extra, reason) => {
      const { engine } = setup();
      const result = await engine.submit({ ...completion, ...extra }, null, null).wait();
      expect(result.status).toBe('failed');
      expect(result.error).toContain(reason);
    });

    it('lists every reason', () => {
      expect(
        unsupportedReason({
          ...completion,
          kind: 'agentic',
          needs: ['mcp'],
          mcp: [{ type: 'http', name: 'a', url: 'u' }],
        }),
      ).toContain('it is an agentic job and it uses MCP servers and it needs the mcp capability');
    });

    it('accepts a plain read-only completion job', () => {
      expect(
        unsupportedReason({
          ...completion,
          permissions: { profile: 'read-only', allowedTools: [], deniedTools: [] },
          needs: ['completion'],
        }),
      ).toBeUndefined();
    });
  });

  describe('running a job', () => {
    it('streams text events and succeeds with the whole reply', async () => {
      const { engine, port } = setup();
      const handle = engine.submit({ ...completion, id: 'rewrite-1' }, null, null);
      const events: AgentEvent[] = [];
      handle.addListener((e) => events.push(e));
      const result = await handle.wait();
      expect(handle.jobId).toBe('rewrite-1');
      expect(result).toMatchObject({ status: 'succeeded', text: 'Hello, world' });
      expect(events).toEqual([
        { type: 'text', text: 'Hello' },
        { type: 'text', text: ', world' },
      ]);
      expect(port.requests[0]?.model).toBeNull();
    });

    it('replays earlier events to a listener added late', async () => {
      const { engine } = setup();
      const handle = engine.submit(completion, null, null);
      await handle.wait();
      const events: AgentEvent[] = [];
      handle.addListener((e) => events.push(e));
      expect(events).toHaveLength(2);
    });

    it('generates a file-name-safe job id when the job has none', () => {
      const { engine } = setup();
      expect(engine.submit(completion, null, null).jobId).toMatch(
        /^rewrite-\d{8}T\d{6}-[a-z0-9]{6}$/,
      );
    });

    it('sends the system prompt first, the prompt second and a justification', async () => {
      const { engine, port } = setup();
      await engine.submit({ ...completion, systemPrompt: ' Be brief. ' }, null, null).wait();
      const request = port.requests[0];
      expect(request?.messages).toEqual([
        { role: 'user', text: 'Be brief.' },
        { role: 'user', text: 'Rewrite this.' },
      ]);
      expect(request?.justification).toContain('rewrite');
    });

    it('asks for a JSON-only reply when the job has a schema', () => {
      const messages = messagesFor({
        ...completion,
        output: { type: 'json-schema', schema: '{"type":"object"}' },
      });
      expect(messages[0]?.text).toContain('{"type":"object"}');
      expect(messages[0]?.text.startsWith('Rewrite this.')).toBe(true);
    });

    it('uses the job model over the resolved model, and trims blanks', async () => {
      const { engine, port } = setup();
      await engine.submit({ ...completion, model: 'gpt-x' }, 'other', null).wait();
      await engine.submit({ ...completion, model: '  ' }, ' fam ', null).wait();
      expect(port.requests.map((r) => r.model)).toEqual(['gpt-x', 'fam']);
    });

    it('fails with a message when the model returns nothing', async () => {
      const { engine, port } = setup();
      port.chunks = ['  '];
      const result = await engine.submit(completion, null, null).wait();
      expect(result.status).toBe('failed');
      expect(result.error).toContain('returned no text');
    });
  });

  describe('failures', () => {
    it.each([
      ['consent-denied', 'was not allowed to use the language model (nope)'],
      ['blocked', 'blocked the request from the vscode-lm engine (nope)'],
      ['no-model', 'found no matching language model (nope)'],
      ['quota', 'usage limit is reached (nope)'],
      ['other', 'language model request failed (nope)'],
    ] as const)('maps %s to a readable message', async (failure, text) => {
      const { engine, port } = setup();
      port.chunks = [];
      port.error = new LanguageModelError(failure, 'nope');
      const result = await engine.submit(completion, null, null).wait();
      expect(result.status).toBe('failed');
      expect(result.error).toContain(text);
      expect(result.engineUnavailable === true).toBe(failure === 'no-model');
    });

    it('keeps the text received before the failure', async () => {
      const { engine, port } = setup();
      port.error = new LanguageModelError('quota', 'limit');
      const result = await engine.submit(completion, null, null).wait();
      expect(result.text).toBe('Hello, world');
    });

    it('turns a plain error into a failed result and never throws', async () => {
      const { engine, port } = setup();
      port.chunks = [];
      port.error = new Error('socket closed');
      const result = await engine.submit(completion, null, null).wait();
      expect(result.status).toBe('failed');
      expect(result.error).toContain('socket closed');
    });
  });

  describe('cancellation and time limits', () => {
    it('cancels through the handle', async () => {
      const { engine, port } = setup();
      port.hang = true;
      const handle = engine.submit(completion, null, null);
      const waiting = handle.wait();
      await new Promise((resolve) => setTimeout(resolve, 0));
      handle.cancel();
      const result = await waiting;
      expect(result.status).toBe('cancelled');
      expect(result.text).toBe('Hello, world');
      expect(port.requests[0]?.token.isCancellationRequested).toBe(true);
    });

    it('cancels when the token given to wait is cancelled', async () => {
      const { engine, port } = setup();
      port.hang = true;
      const source = new CancellationTokenSource();
      const waiting = engine.submit(completion, null, null).wait({ token: source.token });
      source.cancel();
      expect((await waiting).status).toBe('cancelled');
    });

    it('is cancelled at once when the token was cancelled before wait', async () => {
      const { engine, port } = setup();
      port.hang = true;
      const source = new CancellationTokenSource();
      source.cancel();
      expect(
        (await engine.submit(completion, null, null).wait({ token: source.token })).status,
      ).toBe('cancelled');
    });

    it('times out after timeoutMs', async () => {
      const { engine, port, clock } = setup();
      port.hang = true;
      const waiting = engine.submit(completion, null, null).wait({ timeoutMs: 1000 });
      await Promise.resolve();
      await clock.advance(999);
      await clock.advance(1);
      const result = await waiting;
      expect(result.status).toBe('timed_out');
    });

    it('leaves no timer behind after a job that finishes in time', async () => {
      const { engine, clock } = setup();
      const result = await engine.submit(completion, null, null).wait({ timeoutMs: 1000 });
      expect(result.status).toBe('succeeded');
      await clock.advance(5000);
    });

    it('cancel after the job ended changes nothing', async () => {
      const { engine } = setup();
      const handle = engine.submit(completion, null, null);
      const result = await handle.wait();
      handle.cancel();
      expect(await handle.wait()).toEqual(result);
    });
  });
});
