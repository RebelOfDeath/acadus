/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- tool results are poked as JSON */
import { describe, expect, it } from 'vitest';
import {
  createWorkspaceResolver,
  registerOpsServices,
  TOOL_HANDLERS,
  TOOL_SPECS,
  Toolbox,
} from '../../src';
import { formatAgentJobRecord } from '../../src/agents';
import type { AgentJobRecord } from '../../src/model/agents';
import { createAgentTestWorkspace } from '../../src/testing';
import { expectResultShape } from './resultShape';

function setup() {
  const env = createAgentTestWorkspace({ registrations: [registerOpsServices] });
  const toolbox = new Toolbox({
    specs: TOOL_SPECS,
    handlers: TOOL_HANDLERS,
    resolver: createWorkspaceResolver(
      () => [env.workspace],
      () => undefined,
    ),
    braveMode: () => false,
  });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const outcome = await toolbox.call(name, args);
    return { ...outcome, json: outcome.isError ? undefined : JSON.parse(outcome.text) };
  };
  const record = (id: string, finished: string, extra: Partial<AgentJobRecord> = {}) =>
    env.platform.fs.setFile(
      `/project/.acadus/agent-jobs/${id}.json`,
      formatAgentJobRecord({
        schema: 'acadus-agent-job/1',
        id,
        role: 'rewrite',
        kind: 'completion',
        engine: 'fake',
        model: null,
        permissionProfile: 'read-only',
        mcpServers: [],
        status: 'succeeded',
        startedAt: '2026-10-31T10:00:00Z',
        finishedAt: finished,
        durationMs: 1000,
        ...extra,
      }),
    );
  return { ...env, call, record };
}

describe('AgentsToolset wrappers (AGT-52)', () => {
  it('acadus_agent_jobs applies the schema defaults and returns exactly the report fields', async () => {
    const t = setup();
    t.record('a', '2026-10-31T10:00:02Z');
    t.record('b', '2026-10-31T10:00:09Z', { status: 'failed', error: 'boom' });
    const outcome = await t.call('acadus_agent_jobs');
    expect(outcome.isError, outcome.text).toBe(false);
    expectResultShape('acadus_agent_jobs', outcome.json);
    expect(outcome.json.jobs.map((j: any) => j.id)).toEqual(['b', 'a']);
    const failed = await t.call('acadus_agent_jobs', { status: 'Timed-Out', role: ' rewrite ' });
    expect(failed.json).toMatchObject({ matching: 0, jobs: [] });
  });

  it('bad arguments are tool errors with the Kotlin texts', async () => {
    const t = setup();
    expect((await t.call('acadus_agent_jobs', { limit: 0 })).text).toBe(
      'limit takes an integer from 1 to 200, not 0.',
    );
    expect((await t.call('acadus_agent_jobs', { status: 'weird' })).text).toBe(
      "Unknown status 'weird'. Statuses: succeeded, failed, timed_out, cancelled, invalid_output.",
    );
    expect((await t.call('acadus_agent_engines', { engine: 'nope' })).text).toBe(
      "No agent engine called 'nope'. Installed engines: fake.",
    );
  });

  it('acadus_agent_engines lists engines and roles; check runs the engine check under a progress display', async () => {
    const t = setup();
    const plain = await t.call('acadus_agent_engines');
    expectResultShape('acadus_agent_engines', plain.json);
    expect(plain.json.engines).toMatchObject([{ id: 'fake', available: null, detail: null }]);
    expect(plain.json.roles).toHaveLength(6);
    expect(t.platform.prompts.progress).toHaveLength(0);

    const checked = await t.call('acadus_agent_engines', { check: true, engine: 'fake' });
    expectResultShape('acadus_agent_engines', checked.json);
    expect(checked.json.engines[0].available).toBe(true);
    expect(t.platform.prompts.progress[0]?.options.title).toBe('Acadus: checking agent engines');
  });

  it('an empty folder gives an empty list', async () => {
    const t = setup();
    expect((await t.call('acadus_agent_jobs')).json).toEqual({
      matching: 0,
      unreadable: 0,
      jobs: [],
    });
  });
});
