import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { RunnerSmokeRunner, SmokeBackendsKey } from '../../src/implementation';
import { SmokeBackendsImpl } from '../../src/exec/SmokeBackendsImpl';
import { registerExecServices } from '../../src/exec';
import { registerExpServices } from '../../src/exp';
import { registerImplementationServices } from '../../src/implementation';
import { registerManifestServices } from '../../src/manifest';
import { createTestWorkspace } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { FakeAcadusExp } from '../exp/support/FakeAcadusExp';
import { createHarness } from './harness';

const temp = useTempProjects();
const canRun =
  process.platform !== 'win32' &&
  (() => {
    try {
      execFileSync('python3', ['--version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();

describe('the implementation flow with the runners of C5', () => {
  it('composes registerExecServices, registerExpServices and registerImplementationServices without error', () => {
    const { workspace } = createTestWorkspace({
      registrations: [
        registerManifestServices,
        registerExecServices,
        registerExpServices,
        registerImplementationServices,
      ],
    });
    expect(workspace.get(SmokeBackendsKey)).toBeInstanceOf(SmokeBackendsImpl);
    expect(workspace.get(SmokeBackendsKey).runnerKind()).toBe('acadus-exp');
  });

  it('a missing acadus-exp fails the smoke check with the missing-program text and runs nothing', async () => {
    const { workspace, platform } = createTestWorkspace({
      registrations: [registerExecServices, registerExpServices],
    });
    platform.process.strict();
    const out = await new RunnerSmokeRunner(workspace).run(
      '/wt',
      {
        id: 'probe',
        script: 'scripts/probe.py',
        interpreter: 'project',
        inputs: [],
        artifacts: [],
        args: [],
        env: {},
        tests: [],
      },
      { producer: 'probe', params: {} },
      {
        progress: { report() {} },
        token: {
          isCancellationRequested: false,
          onCancellationRequested: () => ({ dispose() {} }),
        },
      },
    );
    expect(out.passed).toBe(false);
    expect(out.message).toContain('acadus-exp');
  });

  it.skipIf(!canRun)(
    'the smoke check runs through acadus-exp in the worktree and the job gets acadus-exp over MCP',
    async () => {
      const h = await createHarness(temp);
      const exp = await FakeAcadusExp.create();
      await exp.scenario('probe', { states: ['queued', 'running', 'finished'] });
      await h.platform.settings.update('acadus.runner.acadusExpExecutable', exp.executable, 'user');
      await h.platform.settings.update('acadus.implementation.mcp.exp', true, 'user');
      await h.platform.settings.update('acadus.implementation.mcp.ide', false, 'user');
      await h.platform.settings.update('acadus.implementation.mcp.kb', false, 'user');
      h.impl.smokeRunner = new RunnerSmokeRunner(h.workspace);
      const plan = await h.approvedPlan();

      const outcome = await h.impl.implement(plan.id);

      const smoke = outcome.record.checks.find((c) => c.check === 'smoke-run');
      expect(smoke).toMatchObject({ status: 'passed', message: 'probe-fake-001' });
      expect(outcome.record.state).toBe('done');
      const runs = await exp.callsTo('run');
      expect(runs).toHaveLength(1);
      expect(runs[0]![runs[0]!.indexOf('--project') + 1]).toBe(outcome.worktree);
      expect(runs[0]).toContain('n=5');
      expect(h.agents.submitted[0]?.mcp).toEqual([
        {
          type: 'stdio',
          name: 'acadus-exp',
          command: exp.executable,
          args: ['--project', outcome.worktree, 'serve', 'mcp'],
          env: {},
        },
      ]);
    },
  );
});
