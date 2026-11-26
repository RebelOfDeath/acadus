import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACADUS_EXP_MISSING, type PropagationResult } from '@acadus/core';
import { InMemoryStateStore, RecordingLogger, ScriptedPrompts } from '@acadus/core/testing';
import { Notifications } from '../../../src/notifications';

function setup() {
  const prompts = new ScriptedPrompts();
  const commands: { id: string; args: unknown[] }[] = [];
  const opened: { path: string; line?: number }[] = [];
  const log = new RecordingLogger();
  let failCommand = false;
  const notifications = new Notifications({
    prompts,
    log,
    runCommand: (id, ...args) => {
      commands.push({ id, args });
      return failCommand ? Promise.reject(new Error('boom')) : Promise.resolve(undefined);
    },
    openFile: (p, line) => {
      opened.push(line === undefined ? { path: p } : { path: p, line });
      return Promise.resolve();
    },
  });
  return {
    prompts,
    commands,
    opened,
    log,
    notifications,
    failCommands: () => {
      failCommand = true;
    },
  };
}

function failed(id: string, extra: Partial<PropagationResult['executed']> = {}): PropagationResult {
  return {
    producerId: id,
    executed: { exitCode: 1, stdout: '', stderr: '', durationMs: 1, runId: 'r1', ...extra },
    updatedArtifacts: [],
    proposedRewrites: [],
    rewriteAttempts: 0,
  };
}

describe('Notifications', () => {
  it('opens the stderr file once when Open stderr is clicked', async () => {
    const { prompts, notifications, opened, commands } = setup();
    prompts.willNotify('open-stderr');
    await notifications.runFailure(failed('train', { stderrFilePath: '/p/.acadus/runs/r1.err' }), {
      timeoutSeconds: 300,
    });
    expect(opened).toEqual([{ path: '/p/.acadus/runs/r1.err' }]);
    expect(commands).toEqual([]);
  });

  it('does nothing when the notification is dismissed', async () => {
    const { prompts, notifications, opened, commands } = setup();
    prompts.willNotify(undefined);
    await notifications.runFailure(failed('train', { stderrFilePath: '/e' }), {
      timeoutSeconds: 1,
    });
    expect(opened).toEqual([]);
    expect(commands).toEqual([]);
    expect(prompts.callsOf('notify')).toHaveLength(1);
  });

  it('shows nothing for a producer that succeeded', async () => {
    const { prompts, notifications } = setup();
    await notifications.runFailure(failed('train', { exitCode: 0 }), { timeoutSeconds: 1 });
    expect(prompts.calls).toEqual([]);
  });

  it('runs the commands of the three acadus-exp missing buttons', async () => {
    for (const [action, command] of [
      ['install-acadus-exp', 'acadus.installAcadusExp'],
      ['use-built-in-runner', 'acadus.useBuiltInRunner'],
      ['open-settings', 'acadus.openSettings'],
    ] as const) {
      const { prompts, notifications, commands } = setup();
      prompts.willNotify(action);
      await notifications.runFailure(
        failed('t', { failureCode: ACADUS_EXP_MISSING, runId: null }),
        {
          timeoutSeconds: 1,
        },
      );
      expect(commands).toEqual([{ id: command, args: [] }]);
    }
  });

  it('shows one notification per failed producer and then the summary of the others', async () => {
    const { prompts, notifications } = setup();
    prompts.lenient();
    await notifications.regenerationFinished(
      [failed('a'), failed('b', { exitCode: 0 }), failed('c', { timedOut: true })],
      { timeoutSeconds: 9 },
    );
    const messages = prompts.callsOf('notify').map((c) => (c.args as { message: string }).message);
    expect(messages).toEqual([
      'a failed (exit 1)',
      'c timed out after 9 s',
      'Regenerated 1 producer, 0 artifacts updated',
    ]);
  });

  it('runs Propagate from Current Outputs for the producer of a finished run', async () => {
    const { prompts, notifications, commands } = setup();
    prompts.willNotify('propagate-from-outputs');
    await notifications.resumedRunEnded({ runId: 'r9', outcome: 'finished', producerId: 'train' });
    expect(commands).toEqual([{ id: 'acadus.propagateFromOutputs', args: ['train'] }]);
  });

  it('logs and survives a command that fails', async () => {
    const { prompts, notifications, commands, log, failCommands } = setup();
    failCommands();
    prompts.willNotify('open-settings');
    await expect(notifications.builtInRunnerSelected()).resolves.toBeUndefined();
    expect(commands).toHaveLength(1);
    expect(log.entries.some((e) => e.level === 'error')).toBe(true);
  });

  describe('graph problems', () => {
    it('announces new problems only and opens the first file', async () => {
      const { prompts, notifications, opened } = setup();
      const root = path.resolve('/proj root');
      prompts.willNotify('open-problem-file');
      const problems = [{ message: 'bad', path: '.acadus/manifest.yaml' }];
      expect(await notifications.graphProblems(root, problems)).toBe(true);
      expect(opened).toEqual([{ path: path.resolve(root, '.acadus/manifest.yaml') }]);
      // Same problem again: no second message.
      expect(await notifications.graphProblems(root, problems)).toBe(false);
      expect(prompts.callsOf('notify')).toHaveLength(1);
      // A different problem shows again.
      prompts.willNotify(undefined);
      expect(await notifications.graphProblems(root, [{ message: 'worse' }])).toBe(true);
    });

    it('keeps the memory per project', async () => {
      const { prompts, notifications } = setup();
      prompts.lenient();
      expect(await notifications.graphProblems('/a', [{ message: 'x' }])).toBe(true);
      expect(await notifications.graphProblems('/b', [{ message: 'x' }])).toBe(true);
    });
  });

  describe('AI degraded (RWR-11)', () => {
    it('shows one notification for the same reason twice and another for a new reason', async () => {
      const { prompts, notifications, commands } = setup();
      prompts.willNotify('open-settings').willNotify(undefined);
      expect(await notifications.aiDegraded('/p', 'no key')).toBe(true);
      expect(await notifications.aiDegraded('/p', 'no key')).toBe(false);
      expect(await notifications.aiDegraded('/p', 'HTTP 401')).toBe(true);
      expect(prompts.callsOf('notify')).toHaveLength(2);
      expect(commands).toEqual([{ id: 'acadus.openSettings', args: [] }]);
    });

    it('keeps the reasons per workspace', async () => {
      const { prompts, notifications } = setup();
      prompts.lenient();
      expect(await notifications.aiDegraded('/a', 'no key')).toBe(true);
      expect(await notifications.aiDegraded('/b', 'no key')).toBe(true);
    });
  });

  describe('missing values file', () => {
    it('runs Regenerate All Stale for Generate Now and keeps the flag unset', async () => {
      const { prompts, notifications, commands } = setup();
      const state = new InMemoryStateStore();
      prompts.willNotify('generate-now');
      await notifications.missingValuesFile('acadus-values.tex', state);
      expect(commands).toEqual([{ id: 'acadus.regenerateAllStale', args: [] }]);
      expect(state.get('acadus.dismissed.missingValuesFile')).toBe(false);
    });

    it("stores the dismissal for Don't ask for this project", async () => {
      const { prompts, notifications, commands } = setup();
      const state = new InMemoryStateStore();
      prompts.willNotify('dismiss-for-project');
      await notifications.missingValuesFile('acadus-values.tex', state);
      expect(state.get('acadus.dismissed.missingValuesFile')).toBe(true);
      expect(commands).toEqual([]);
    });
  });

  it('offers to connect Overleaf when it is not connected', async () => {
    const { prompts, notifications, commands } = setup();
    prompts.willNotify('connect-overleaf');
    await notifications.overleafNotConnected();
    expect(commands).toEqual([{ id: 'acadus.connectOverleaf', args: [] }]);
  });

  it('shows the plain messages without actions', async () => {
    const { prompts, notifications } = setup();
    prompts.lenient();
    await notifications.runExported('.acadus/exports/r.json');
    await notifications.runNotExported('not-finished');
    await notifications.rewriteSkipped('sentence not found in document');
    await notifications.runSuccess({ producers: 0, artifacts: 3, rewrites: 0, rewriteAttempts: 0 });
    const messages = prompts.callsOf('notify').map((c) => (c.args as { message: string }).message);
    expect(messages).toEqual([
      'Run exported for acadus-kb',
      'Run not exported',
      'Rewrite skipped: sentence not found in document',
      'Regenerated 0 producers, 3 artifacts updated',
    ]);
  });
});
