import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type AgentEngine,
  type AgentHandle,
  type AgentJob,
  FORBID_REAL_ENGINES_ENV,
  REAL_ENGINE_IDS,
} from '../../src';
import { CompletableAgentHandle } from '../../src/agents';
import { FakeAgentEngine, createAgentTestWorkspace } from '../../src/testing';

/**
 * ACADUS_FORBID_REAL_ENGINES makes the agent service refuse every engine that reaches a model, before any
 * process or request starts. Two audit probes once made paid `claude` calls by accident.
 */

/** An engine that would start a process or a request: it counts what reaches it. */
class WouldReachAModel implements AgentEngine {
  submitted = 0;
  readonly capabilities = new Set(['completion', 'agentic', 'mcp'] as const);
  constructor(readonly id: string) {}
  check() {
    return Promise.resolve({ available: true, detail: 'real' });
  }
  submit(job: AgentJob): AgentHandle {
    this.submitted += 1;
    const handle = new CompletableAgentHandle(job.id ?? 'x');
    handle.complete({ status: 'succeeded', text: 'a real model answered' });
    return handle;
  }
}

afterEach(() => vi.unstubAllEnvs());

function setup(id: string, engine: AgentEngine) {
  const env = createAgentTestWorkspace({ defaultEngine: id });
  env.registry.register(engine);
  const job: AgentJob = { role: 'rewrite', kind: 'completion', prompt: 'hello' };
  return { ...env, job };
}

describe('ACADUS_FORBID_REAL_ENGINES', () => {
  it('names the engines that reach a model', () => {
    expect([...REAL_ENGINE_IDS].sort()).toEqual(
      ['claude-cli', 'codex-cli', 'openai-compatible', 'vscode-lm'].sort(),
    );
    expect(FORBID_REAL_ENGINES_ENV).toBe('ACADUS_FORBID_REAL_ENGINES');
  });

  it('every vitest run has it set', () => {
    expect(process.env[FORBID_REAL_ENGINES_ENV]).toBe('1');
  });

  it.each([...REAL_ENGINE_IDS])(
    'refuses %s before it is started, and the result names the variable',
    async (id) => {
      const real = new WouldReachAModel(id);
      const env = setup(id, real);
      const result = await env.agents.run(env.job);
      expect(result.status).toBe('failed');
      expect(result.error).toContain('ACADUS_FORBID_REAL_ENGINES');
      expect(result.error).toContain(`"${id}"`);
      expect(real.submitted).toBe(0);
    },
  );

  it('refuses when only the workspace environment sets it, not the process', async () => {
    vi.stubEnv(FORBID_REAL_ENGINES_ENV, '');
    const real = new WouldReachAModel('claude-cli');
    const env = createAgentTestWorkspace({
      defaultEngine: 'claude-cli',
      env: { env: { PATH: '/usr/bin', [FORBID_REAL_ENGINES_ENV]: '1' } },
    });
    env.registry.register(real);
    const result = await env.agents.run({ role: 'rewrite', kind: 'completion', prompt: 'hi' });
    expect(result.error).toContain('ACADUS_FORBID_REAL_ENGINES');
    expect(real.submitted).toBe(0);
  });

  it('refuses a job that reaches a real engine through a role row, the legacy backend, or a conf file', async () => {
    const real = new WouldReachAModel('openai-compatible');
    const env = createAgentTestWorkspace({ defaultEngine: null });
    env.registry.register(real);
    await env.platform.settings.update('acadus.ai.backend', 'http', 'user');
    const viaBackend = await env.agents.run({ role: 'rewrite', kind: 'completion', prompt: 'x' });
    expect(viaBackend.error).toContain('ACADUS_FORBID_REAL_ENGINES');
    await env.platform.settings.update(
      'acadus.agents.roles',
      { plan: { engine: 'openai-compatible' } },
      'user',
    );
    const viaRow = await env.agents.run({ role: 'plan', kind: 'completion', prompt: 'x' });
    expect(viaRow.error).toContain('ACADUS_FORBID_REAL_ENGINES');
    env.platform.fs.setFile(
      '/home/tester/.acadus/acadus.conf',
      'acadus.agents.roles.implement.engine = "openai-compatible"\n',
    );
    const viaConf = await env.agents.run({ role: 'implement', kind: 'completion', prompt: 'x' });
    expect(viaConf.error).toContain('ACADUS_FORBID_REAL_ENGINES');
    expect(real.submitted).toBe(0);
  });

  it('still writes the job record, with the refusal as the error', async () => {
    const env = setup('claude-cli', new WouldReachAModel('claude-cli'));
    await env.agents.run(env.job);
    const names = (await env.platform.fs.readDir('/project/.acadus/agent-jobs')).map((e) => e.name);
    expect(names).toHaveLength(1);
    const record = JSON.parse(
      await env.platform.fs.readText(`/project/.acadus/agent-jobs/${names[0]}`),
    ) as { status: string; error: string };
    expect(record.status).toBe('failed');
    expect(record.error).toContain('ACADUS_FORBID_REAL_ENGINES');
  });

  it.each([...REAL_ENGINE_IDS])('lets a registered fake engine named %s run', async (id) => {
    const fake = new FakeAgentEngine(id);
    fake.reply('fake answer');
    const env = createAgentTestWorkspace({ defaultEngine: id });
    env.registry.register(fake);
    const result = await env.agents.run({ role: 'rewrite', kind: 'completion', prompt: 'hi' });
    expect(result).toMatchObject({ status: 'succeeded', text: 'fake answer' });
    expect(fake.submitted).toHaveLength(1);
  });

  it('lets the default fake engine run', async () => {
    const env = createAgentTestWorkspace();
    const result = await env.agents.run({ role: 'rewrite', kind: 'completion', prompt: 'hi' });
    expect(result.status).toBe('succeeded');
  });

  it('does not touch engines that are not real, with the variable set', async () => {
    const other = new WouldReachAModel('my-own-engine');
    const env = setup('my-own-engine', other);
    expect((await env.agents.run(env.job)).status).toBe('succeeded');
    expect(other.submitted).toBe(1);
  });

  it.each(['', '0'])(
    'runs real engines when the variable is %j (and nothing forbids it)',
    async (value) => {
      vi.stubEnv(FORBID_REAL_ENGINES_ENV, value);
      const real = new WouldReachAModel('claude-cli');
      const env = setup('claude-cli', real);
      expect((await env.agents.run(env.job)).status).toBe('succeeded');
      expect(real.submitted).toBe(1);
    },
  );
});
