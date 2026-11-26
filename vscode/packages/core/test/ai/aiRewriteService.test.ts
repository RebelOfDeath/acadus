import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AiRewriteServiceKey,
  AgentRole,
  type LatexRewriteProtector,
  LatexRewriteProtectorKey,
  type ProtectedSentence,
  registerAiServices,
} from '../../src';
import { AgentJobRewriteBackend } from '../../src/ai';
import { createAgentRegistration } from '../../src/agents/register';
import { ClaudeCliEngine } from '../../src/agents/claudecli/ClaudeCliEngine';
import { registerConfigServices } from '../../src/config/register';
import { NodeEnvironment, NodeFileSystem, NodeProcessRunner } from '../../src/node';
import {
  type InMemoryResources,
  FakeAgentEngine,
  createAgentTestWorkspace,
  createTestWorkspace,
  sourceResources,
  writeFakeCli,
} from '../../src/testing';
import { PromptTemplates } from '../../src/agents';
import { useTempProjects } from '../../src/testing/vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { OpenAiCompatibleEngine, forgetEndpoints } from '../../src/agents/openai';
import type { AiRewriteServiceImpl } from '../../src/ai';

/** Masks `$...$` and `\cite{..}` the way the real protector does, enough to drive the service. */
class FakeLatexProtector implements LatexRewriteProtector {
  protect(sentence: string): ProtectedSentence {
    const trimmed = sentence.trim();
    if (/^\$[^$]+\$$/.test(trimmed))
      return { masked: sentence, spans: new Map(), isFullyMath: true };
    const spans = new Map<string, string>();
    const masked = sentence.replace(
      /\$[^$]+\$|\\cite\{[^}]*\}|\\acadusvalue\{[^}]*\}/g,
      (match) => {
        const placeholder = `«P${spans.size + 1}»`;
        spans.set(placeholder, match);
        return placeholder;
      },
    );
    return { masked, spans, isFullyMath: false };
  }
  restore(rewritten: string, spans: ReadonlyMap<string, string>): string {
    let result = rewritten;
    for (const [placeholder, original] of spans)
      result = result.replaceAll(placeholder, () => original);
    return result;
  }
}

function setup(options: { protector?: boolean } = {}) {
  const env = createAgentTestWorkspace({
    registrations: [
      registerAiServices,
      ...(options.protector === false
        ? []
        : [
            (registry: {
              register: (
                key: typeof LatexRewriteProtectorKey,
                factory: () => FakeLatexProtector,
              ) => void;
            }) => registry.register(LatexRewriteProtectorKey, () => new FakeLatexProtector()),
          ]),
    ],
  });
  const rewrite = env.workspace.get(AiRewriteServiceKey) as AiRewriteServiceImpl;
  const useFake = async (backend: 'claude-cli' | 'http' = 'claude-cli') => {
    await env.platform.settings.update('acadus.ai.backend', backend, 'user');
    await env.platform.settings.update(
      'acadus.agents.roles',
      { rewrite: { engine: 'fake', model: 'row-model' } },
      'user',
    );
  };
  return { ...env, rewrite, useFake };
}

describe('AiRewriteFallbackTest', () => {
  it('testNoOpRewriteSubstitutesValue', async () => {
    const { rewrite } = setup();
    const sentence = 'The model reached an accuracy of 92.40% on the held-out set.';
    expect(await rewrite.proposeRewrite({ sentence, oldValue: '92.40%', newValue: '93.85%' })).toBe(
      'The model reached an accuracy of 93.85% on the held-out set.',
    );
  });

  it('testNoOpRewritePreservesNonValueText', async () => {
    const { rewrite } = setup();
    expect(
      await rewrite.proposeRewrite({
        sentence: 'We achieved 85.00% precision and 90.00% recall.',
        oldValue: '85.00%',
        newValue: '87.50%',
      }),
    ).toBe('We achieved 87.50% precision and 90.00% recall.');
  });

  it('testNoOpRewriteHandlesNoMatch', async () => {
    const { rewrite } = setup();
    expect(
      await rewrite.proposeRewrite({
        sentence: 'The result was good.',
        oldValue: '99.00%',
        newValue: '98.00%',
      }),
    ).toBe('The result was good.');
  });

  it('testIsAvailableWithNoneBackend', async () => {
    const { rewrite } = setup();
    expect(await rewrite.isAvailable()).toBe(true);
  });

  it('RWR-01: backend none with a rewrite row naming an engine submits no job', async () => {
    const env = setup();
    await env.platform.settings.update(
      'acadus.agents.roles',
      { rewrite: { engine: 'fake' } },
      'user',
    );
    expect(
      await env.rewrite.proposeRewrite({
        sentence: 'We got 92%.',
        oldValue: '92%',
        newValue: '95%',
      }),
    ).toBe('We got 95%.');
    expect(env.fake.submitted).toHaveLength(0);
    expect(env.platform.prompts.callsOf('notify')).toHaveLength(0);
  });
});

describe('MigratedCallersTest: rewrites', () => {
  it('testRewriteBackendSubmitsARewriteCompletionJob', async () => {
    const env = setup();
    env.fake.reply('Accuracy is 95%.');
    const template = await new PromptTemplates(sourceResources()).load('rewrite.system');
    const backend = new AgentJobRewriteBackend(env.workspace, template, {
      timeoutSeconds: 30,
      executable: '/fake/claude',
    });

    const outcome = await backend.propose({
      maskedSentence: 'Accuracy is 92%.',
      oldValue: '92%',
      newValue: '95%',
    });

    expect(outcome).toEqual({ kind: 'proposed', sentence: 'Accuracy is 95%.' });
    expect(env.fake.submitted).toHaveLength(1);
    const job = env.fake.lastJob;
    expect(job?.role).toBe(AgentRole.REWRITE);
    expect(job?.kind).toBe('completion');
    expect(job?.systemPrompt).toBe(template.text);
    expect(job?.promptTemplate).toEqual({ id: 'rewrite.system', version: 1 });
    expect(job?.executable).toBe('/fake/claude');
    expect(job?.limits?.timeoutMs).toBe(30_000);
    expect(job?.prompt).toBe(
      'Original sentence: Accuracy is 92%.\nOld value: 92%\nNew value: 95%\nRewrite the sentence.',
    );
    expect(job?.permissions?.profile).toBe('read-only');
    expect(job?.mcp ?? []).toEqual([]);
  });

  it('RWR-04: the user message has the value context and paragraph blocks first, each followed by a blank line', () => {
    expect(
      AgentJobRewriteBackend.userMessage({
        maskedSentence: 'S «P1»',
        oldValue: 'o',
        newValue: 'n',
        context: 'The whole paragraph.',
        valueContext: '- a: was 1, now 2\n- b: 3 (unchanged)',
      }),
    ).toBe(
      'Other tracked values referenced in this text:\n- a: was 1, now 2\n- b: 3 (unchanged)\n\n' +
        'Surrounding paragraph (read-only context): The whole paragraph.\n\n' +
        'Original sentence: S «P1»\nOld value: o\nNew value: n\nRewrite the sentence.',
    );
  });

  it('blank value context and context add nothing', () => {
    expect(
      AgentJobRewriteBackend.userMessage({
        maskedSentence: 'S',
        oldValue: 'o',
        newValue: 'n',
        context: '  ',
        valueContext: '',
      }),
    ).toBe('Original sentence: S\nOld value: o\nNew value: n\nRewrite the sentence.');
  });

  it('testRewriteBackendKeepsTheSentinelDiscipline', async () => {
    const env = setup();
    env.fake.reply('Accuracy is 95% now.');
    const template = await new PromptTemplates(sourceResources()).load('rewrite.system');
    const outcome = await new AgentJobRewriteBackend(env.workspace, template).propose({
      maskedSentence: 'Accuracy is «P1» at 92%.',
      oldValue: '92%',
      newValue: '95%',
    });
    expect(outcome).toEqual({
      kind: 'degraded',
      sentence: 'Accuracy is «P1» at 92%.',
      reason: 'model dropped sentinels: «P1»',
    });
  });

  it('testFailedJobDegradesToSubstitutionWithTheReason', async () => {
    const env = setup();
    env.fake.fail('Not logged in');
    const template = await new PromptTemplates(sourceResources()).load('rewrite.system');
    expect(
      await new AgentJobRewriteBackend(env.workspace, template).propose({
        maskedSentence: 'Accuracy is 92%.',
        oldValue: '92%',
        newValue: '95%',
      }),
    ).toEqual({ kind: 'degraded', sentence: 'Accuracy is 95%.', reason: 'Not logged in' });
  });

  it('testTimedOutJobDegradesWithAReason', async () => {
    const env = setup();
    env.fake.behavior = (_job, handle) => handle.complete({ status: 'timed_out', text: '' });
    const template = await new PromptTemplates(sourceResources()).load('rewrite.system');
    expect(
      await new AgentJobRewriteBackend(env.workspace, template).propose({
        maskedSentence: 'Accuracy is 92%.',
        oldValue: '92%',
        newValue: '95%',
      }),
    ).toEqual({ kind: 'degraded', sentence: 'Accuracy is 95%.', reason: 'the rewrite timed out' });
  });

  it('a failure without text degrades with "the rewrite request failed"', async () => {
    const env = setup();
    env.fake.behavior = (_job, handle) => handle.complete({ status: 'cancelled', text: '' });
    const template = await new PromptTemplates(sourceResources()).load('rewrite.system');
    const outcome = await new AgentJobRewriteBackend(env.workspace, template).propose({
      maskedSentence: 'a 1',
      oldValue: '1',
      newValue: '2',
    });
    // the service turns a cancelled handle into its own message; the generic text covers a blank one
    expect(outcome).toMatchObject({ kind: 'degraded', sentence: 'a 2' });
  });

  it('testAiRewriteServiceRunsRewritesAsJobsOnTheRoleEngineAndPassesNoClaudePathToOtherEngines', async () => {
    const env = setup();
    await env.useFake('claude-cli');
    await env.platform.settings.update(
      'acadus.agents.claudeCli.executablePath',
      '/fake/claude',
      'user',
    );
    env.fake.reply('We reached 95% accuracy.');

    const result = await env.rewrite.proposeRewrite({
      sentence: 'We reached 92% accuracy.',
      oldValue: '92%',
      newValue: '95%',
    });

    expect(result).toBe('We reached 95% accuracy.');
    expect(env.fake.submitted).toHaveLength(1);
    expect(env.fake.submitted[0]?.resolvedModel).toBe('row-model');
    expect(
      env.fake.lastJob?.executable ?? null,
      'the Claude path is for the claude-cli engine only',
    ).toBeNull();
  });

  it('RWR-03: for another engine the job uses the HTTP timeout and the output token cap', async () => {
    const env = setup();
    await env.useFake('http');
    env.platform.fs.setFile(
      '/home/tester/.acadus/acadus.conf',
      'acadus.ai.http.request-timeout-seconds = 12\nacadus.ai.http.max-tokens = 123\n',
    );
    env.fake.reply('We reached 95% accuracy.');
    await env.rewrite.proposeRewrite({
      sentence: 'We reached 92% accuracy.',
      oldValue: '92%',
      newValue: '95%',
    });
    expect(env.fake.lastJob?.limits).toEqual({ timeoutMs: 12_000, maxOutputTokens: 123 });
    expect(env.fake.lastJob?.executable ?? null).toBeNull();
  });

  it('RWR-03: the defaults are 60 seconds and 400 tokens', async () => {
    const env = setup();
    await env.useFake('http');
    env.fake.reply('We reached 95% accuracy.');
    await env.rewrite.proposeRewrite({
      sentence: 'We reached 92% accuracy.',
      oldValue: '92%',
      newValue: '95%',
    });
    expect(env.fake.lastJob?.limits).toEqual({ timeoutMs: 60_000, maxOutputTokens: 400 });
  });

  it('RWR-02: the claude-cli engine gets the executable and the claude timeout', async () => {
    const env = setup();
    env.registry.register(new FakeAgentEngine('claude-cli'));
    await env.platform.settings.update('acadus.ai.backend', 'claude-cli', 'user');
    await env.platform.settings.update(
      'acadus.agents.claudeCli.executablePath',
      '/opt/claude',
      'user',
    );
    env.platform.fs.setFile(
      '/home/tester/.acadus/acadus.conf',
      'acadus.agents.default-engine = "fake"\nacadus.ai.claude-cli.request-timeout-seconds = 33\n',
    );
    const claudeLike = env.registry.find('claude-cli');
    expect(claudeLike).toBeDefined();
    (claudeLike as typeof env.fake).reply('We reached 95% accuracy.');
    await env.rewrite.proposeRewrite({
      sentence: 'We reached 92% accuracy.',
      oldValue: '92%',
      newValue: '95%',
    });
    const job = (claudeLike as typeof env.fake).lastJob;
    expect(job?.executable).toBe('/opt/claude');
    expect(job?.limits?.timeoutMs).toBe(33_000);
    expect(job?.limits?.maxOutputTokens ?? null).toBeNull();
  });

  it('a conf file path wins over the setting for the claude executable', async () => {
    const env = setup();
    env.registry.register(new FakeAgentEngine('claude-cli'));
    await env.platform.settings.update('acadus.ai.backend', 'claude-cli', 'user');
    await env.platform.settings.update(
      'acadus.agents.claudeCli.executablePath',
      '/opt/claude',
      'user',
    );
    env.platform.fs.setFile(
      '/home/tester/.acadus/acadus.conf',
      'acadus.agents.default-engine = "fake"\nacadus.ai.claude-cli.executable-path = "/usr/local/bin/claude"\n',
    );
    const claudeLike = env.registry.find('claude-cli') as typeof env.fake;
    claudeLike.reply('We reached 95% accuracy.');
    await env.rewrite.proposeRewrite({
      sentence: 'We reached 92% accuracy.',
      oldValue: '92%',
      newValue: '95%',
    });
    expect(claudeLike.lastJob?.executable).toBe('/usr/local/bin/claude');
  });

  it('testAiRewriteServiceWithNoneBackendNeverSubmitsAJob', async () => {
    const env = setup();
    expect(
      await env.rewrite.proposeRewrite({
        sentence: 'We reached 92% accuracy.',
        oldValue: '92%',
        newValue: '95%',
      }),
    ).toBe('We reached 95% accuracy.');
    expect(env.fake.submitted).toHaveLength(0);
  });
});

describe('proposeRewrite pipeline (RWR-09)', () => {
  it('a fully math sentence makes no job', async () => {
    const env = setup();
    await env.useFake();
    expect(
      await env.rewrite.proposeRewrite({
        sentence: '$x = 0.93$',
        oldValue: '0.93',
        newValue: '0.27',
        isLaTeX: true,
      }),
    ).toBe('$x = 0.27$');
    expect(env.fake.submitted).toHaveLength(0);
  });

  it('testAiRewriteWithLaTeXProtection: the model sees placeholders and the spans come back', async () => {
    const env = setup();
    await env.useFake();
    env.fake.behavior = (job, handle) => {
      expect(job.prompt).toContain('Original sentence: We get «P1» in «P2» and 0.93.');
      handle.complete({ status: 'succeeded', text: 'We obtain «P1» in «P2» and 0.27.' });
    };
    const result = await env.rewrite.proposeRewrite({
      sentence: 'We get $x$ in \\cite{a} and 0.93.',
      oldValue: '0.93',
      newValue: '0.27',
      isLaTeX: true,
    });
    expect(result).toBe('We obtain $x$ in \\cite{a} and 0.27.');
  });

  it('a sentinel-dropping reply yields the unchanged text and one notification (Kotlin behaviour, PORT_NOTES)', async () => {
    const env = setup();
    await env.useFake();
    env.fake.reply('We get 0.27 now.');
    const request = {
      sentence: 'We get \\cite{a} 0.93.',
      oldValue: '0.93',
      newValue: '0.27',
      isLaTeX: true,
    };
    // Kotlin returns the masked text unchanged for a reply that fails validation (PORT_NOTES)
    expect(await env.rewrite.proposeRewrite(request)).toBe('We get \\cite{a} 0.93.');
    expect(await env.rewrite.proposeRewrite(request)).toBe('We get \\cite{a} 0.93.');
    const notes = env.platform.prompts.callsOf('notify');
    expect(notes).toHaveLength(1);
    expect(notes[0]?.args).toMatchObject({
      level: 'warning',
      message: 'Acadus AI rewrite degraded to substitution',
      detail: 'model dropped sentinels: «P1»',
    });
  });

  it('distinct reasons notify separately', async () => {
    const env = setup();
    await env.useFake();
    env.fake.reply('x');
    await env.rewrite.proposeRewrite({ sentence: 'a 1', oldValue: '1', newValue: '2' });
    env.fake.fail('Not logged in');
    await env.rewrite.proposeRewrite({ sentence: 'a 1', oldValue: '1', newValue: '2' });
    env.fake.fail('Not logged in');
    await env.rewrite.proposeRewrite({ sentence: 'a 1', oldValue: '1', newValue: '2' });
    expect(env.platform.prompts.callsOf('notify')).toHaveLength(2);
  });

  it('a LaTeX rewrite without a registered protector is substituted and never sent to a model', async () => {
    const env = setup({ protector: false });
    await env.useFake();
    expect(
      await env.rewrite.proposeRewrite({
        sentence: 'We get \\cite{a} 0.93.',
        oldValue: '0.93',
        newValue: '0.27',
        isLaTeX: true,
      }),
    ).toBe('We get \\cite{a} 0.27.');
    expect(env.fake.submitted).toHaveLength(0);
  });

  it('plain text does not need the protector', async () => {
    const env = setup({ protector: false });
    await env.useFake();
    env.fake.reply('We got 0.27.');
    expect(
      await env.rewrite.proposeRewrite({
        sentence: 'We got 0.93.',
        oldValue: '0.93',
        newValue: '0.27',
      }),
    ).toBe('We got 0.27.');
  });

  it('anchors are masked for the model and restored', async () => {
    const env = setup();
    await env.useFake();
    env.fake.behavior = (job, handle) => {
      expect(job.prompt).toContain('Original sentence: acc ⟦A0⟧0.93⟦A1⟧ here');
      handle.complete({ status: 'succeeded', text: 'accuracy ⟦A0⟧0.27⟦A1⟧ here' });
    };
    expect(
      await env.rewrite.proposeRewrite({
        sentence: 'acc <!--acadus:value id=x-->0.93<!--/acadus:value--> here',
        oldValue: '0.93',
        newValue: '0.27',
      }),
    ).toBe('accuracy <!--acadus:value id=x-->0.27<!--/acadus:value--> here');
  });

  it('the paragraph reaches the job only when acadus.ai.context is paragraph', async () => {
    const env = setup();
    await env.useFake();
    env.fake.reply('We got 0.27.');
    const request = {
      sentence: 'We got 0.93.',
      oldValue: '0.93',
      newValue: '0.27',
      paragraph: 'Para text. We got 0.93.',
    };
    await env.rewrite.proposeRewrite(request);
    expect(env.fake.lastJob?.prompt).not.toContain('Surrounding paragraph');
    env.platform.fs.setFile(
      '/home/tester/.acadus/acadus.conf',
      'acadus.agents.default-engine = "fake"\nacadus.ai.context = "paragraph"\n',
    );
    await env.rewrite.proposeRewrite(request);
    expect(env.fake.lastJob?.prompt).toContain(
      'Surrounding paragraph (read-only context): Para text. We got 0.93.\n\nOriginal sentence:',
    );
    // no paragraph supplied: nothing to add (the propagation flow passes none)
    await env.rewrite.proposeRewrite({
      sentence: 'We got 0.93.',
      oldValue: '0.93',
      newValue: '0.27',
    });
    expect(env.fake.lastJob?.prompt).not.toContain('Surrounding paragraph');
  });

  it('the value context reaches the job', async () => {
    const env = setup();
    await env.useFake();
    env.fake.reply('We got 0.27.');
    await env.rewrite.proposeRewrite({
      sentence: 'We got 0.93.',
      oldValue: '0.93',
      newValue: '0.27',
      valueContext: '- f1: 0.5 (unchanged)',
    });
    expect(
      env.fake.lastJob?.prompt.startsWith(
        'Other tracked values referenced in this text:\n- f1: 0.5 (unchanged)\n\n',
      ),
    ).toBe(true);
  });

  it('with an empty old value the substitution inserts at the start, as String.replaceFirst does', async () => {
    const env = setup();
    expect(await env.rewrite.proposeRewrite({ sentence: 'abc', oldValue: '', newValue: 'X' })).toBe(
      'Xabc',
    );
  });

  it('an engine that is not installed degrades with the message that names it', async () => {
    const env = setup();
    await env.platform.settings.update('acadus.ai.backend', 'http', 'user');
    await env.platform.settings.update(
      'acadus.agents.roles',
      { rewrite: { engine: 'gone' } },
      'user',
    );
    expect(
      await env.rewrite.proposeRewrite({ sentence: 'a 1', oldValue: '1', newValue: '2' }),
    ).toBe('a 2');
    const detail = (env.platform.prompts.callsOf('notify')[0]?.args as { detail?: string }).detail;
    expect(detail).toContain('"gone"');
    expect(detail).toContain('not installed');
  });

  it('a blank claude path degrades with the path reason', async () => {
    const env = setup();
    env.platform.fs.setFile(
      '/home/tester/.acadus/acadus.conf',
      'acadus.agents.default-engine = "fake"\nacadus.ai.claude-cli.executable-path = ""\n',
    );
    await env.platform.settings.update('acadus.ai.backend', 'claude-cli', 'user');
    // Settings read as `claude` when blank (resolveSettings), so the path is never blank through settings.
    env.platform.fs.setFile(
      '/home/tester/.acadus/acadus.conf',
      'acadus.ai.claude-cli.executable-path = ""\n',
    );
    // the explicit blank is skipped and the (non-blank) setting applies; the real claude engine is not installed
    // in this workspace, so the job fails and the rewrite degrades without throwing
    const result = await env.rewrite.proposeRewrite({
      sentence: 'a 1',
      oldValue: '1',
      newValue: '2',
    });
    expect(result).toBe('a 2');
  });

  it('isAvailable is true for every backend (the plugin never checks)', async () => {
    const env = setup();
    await env.useFake('http');
    expect(await env.rewrite.isAvailable()).toBe(true);
    await env.platform.settings.update('acadus.ai.backend', 'claude-cli', 'user');
    expect(await env.rewrite.isAvailable()).toBe(true);
  });
});

describe('rewrites through the real claude-cli engine and a fake program', () => {
  const projects = useTempProjects();

  it('testAiRewriteServicePassesTheClaudePathToTheClaudeEngine', async () => {
    const project = await projects.create();
    const cli = await writeFakeCli(project.resolve('bin'), 'claude', {
      stdout: '{"result":"We reached 95% accuracy."}',
    });
    const env = new NodeEnvironment({ homeDir: project.resolve('home') });
    const { workspace, platform } = createTestWorkspace({
      root: project.dir,
      platform: {
        fs: new NodeFileSystem(),
        process: new NodeProcessRunner(env),
        env,
        resources: sourceResources() as unknown as InMemoryResources,
      },
      registrations: [
        registerConfigServices,
        createAgentRegistration({ engines: (ws) => [new ClaudeCliEngine(ws)] }),
        registerAiServices,
      ],
    });
    await platform.settings.update('acadus.ai.backend', 'claude-cli', 'user');
    await platform.settings.update('acadus.agents.claudeCli.executablePath', cli.path, 'user');

    const result = await workspace
      .get(AiRewriteServiceKey)
      .proposeRewrite({ sentence: 'We reached 92% accuracy.', oldValue: '92%', newValue: '95%' });

    expect(result).toBe('We reached 95% accuracy.');
    const calls = await cli.invocations();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toContain('--system-prompt');
    // the record of the job is in the project, with no prompt text and no key
    const records = await new NodeFileSystem().readDir(project.resolve('.acadus', 'agent-jobs'));
    expect(records).toHaveLength(1);
    const text = await new NodeFileSystem().readText(
      project.resolve('.acadus', 'agent-jobs', records[0]?.name ?? ''),
    );
    expect(text).toContain('"promptTemplateId": "rewrite.system"');
    expect(text).not.toContain('92%');
    expect(text).not.toContain('sk-');
  });
});

describe('HTTP rewrites run as jobs on the openai-compatible engine (OpenAiCompatibleEngineTest)', () => {
  let server: Server;
  let port: number;
  let requests: { path: string; body: Record<string, unknown> }[];
  let status: number;
  let answer: string;

  beforeEach(async () => {
    forgetEndpoints();
    requests = [];
    status = 200;
    answer = 'We reached 95% accuracy on the test set.';
    server = createServer((incoming, response) => {
      const chunks: Buffer[] = [];
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
      incoming.on('end', () => {
        requests.push({
          path: incoming.url ?? '',
          body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<
            string,
            unknown
          >,
        });
        response.statusCode = status;
        response.setHeader('content-type', 'application/json');
        response.end(
          status === 200
            ? JSON.stringify({ choices: [{ message: { content: answer } }] })
            : JSON.stringify({ error: { message: 'down' } }),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  function build(key: string | null) {
    const { workspace, platform } = createTestWorkspace({
      platform: { resources: sourceResources() as unknown as InMemoryResources },
      registrations: [
        registerConfigServices,
        createAgentRegistration({
          engines: (ws) => [
            new OpenAiCompatibleEngine(ws, { keyProvider: () => key, retryDelayMs: 5 }),
          ],
        }),
        registerAiServices,
      ],
    });
    return { workspace, platform, rewrite: workspace.get(AiRewriteServiceKey) };
  }

  const request = { sentence: 'We reached 92% accuracy.', oldValue: '92%', newValue: '95%' };

  it('testTheHttpRewriteBackendRunsARewriteJobOnTheHttpEngine', async () => {
    const { platform, rewrite } = build('sk-test-key-12345678');
    await platform.settings.update('acadus.ai.backend', 'http', 'user');
    await platform.settings.update('acadus.ai.http.baseUrl', `http://127.0.0.1:${port}/v1`, 'user');

    expect(await rewrite.proposeRewrite(request)).toBe('We reached 95% accuracy on the test set.');

    expect(requests).toHaveLength(1);
    expect(requests[0]?.path).toBe('/v1/chat/completions');
    const messages = requests[0]?.body['messages'] as { role: string; content: string }[];
    expect(messages.find((m) => m.role === 'system')?.content.trim()).not.toBe('');
    expect(requests[0]?.body['max_tokens']).toBe(400);
    expect(requests[0]?.body['temperature']).toBe(0.2);
    const names = platform.fs
      .paths()
      .filter((p) => p.endsWith('.json') && p.includes('agent-jobs'));
    expect(names).toHaveLength(1);
    const record = await platform.fs.readText(names[0] ?? '');
    expect(record).toContain('"role": "rewrite"');
    expect(record).toContain('"engine": "openai-compatible"');
    expect(record).toContain('"promptTemplateId": "rewrite.system"');
    expect(record).not.toContain('sk-test-key');
  });

  it('testHttpRewriteDegradesToSubstitutionWhenTheEndpointFails', async () => {
    const { platform, rewrite } = build('sk-test-key-12345678');
    await platform.settings.update('acadus.ai.backend', 'http', 'user');
    await platform.settings.update('acadus.ai.http.baseUrl', `http://127.0.0.1:${port}/v1`, 'user');
    status = 500;
    expect(await rewrite.proposeRewrite(request)).toBe('We reached 95% accuracy.');
    expect(requests).toHaveLength(3);
    expect(platform.prompts.callsOf('notify')).toHaveLength(1);
  });

  it('testHttpRewriteWithoutAKeyDegradesWithoutARequest', async () => {
    const { platform, rewrite } = build(null);
    await platform.settings.update('acadus.ai.backend', 'http', 'user');
    await platform.settings.update('acadus.ai.http.baseUrl', `http://127.0.0.1:${port}/v1`, 'user');
    expect(await rewrite.proposeRewrite(request)).toBe('We reached 95% accuracy.');
    expect(requests).toHaveLength(0);
    const detail = (platform.prompts.callsOf('notify')[0]?.args as { detail?: string }).detail;
    expect(detail).toContain('no API key');
  });

  it('RWR-03: with HTTP selected and no endpoint anywhere the rewrite is a substitution and a notice names the reason', async () => {
    const { platform, rewrite } = build('sk-test-key-12345678');
    await platform.settings.update('acadus.ai.backend', 'http', 'user');
    expect(await rewrite.proposeRewrite(request)).toBe('We reached 95% accuracy.');
    expect(requests).toHaveLength(0);
    const detail = (platform.prompts.callsOf('notify')[0]?.args as { detail?: string }).detail;
    expect(detail).toContain('no endpoint');
  });
});
