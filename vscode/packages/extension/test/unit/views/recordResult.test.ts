import {
  ExperimentResultError,
  ExperimentResultRecorderKey,
  ExperimentServiceKey,
  type ExperimentStatus,
  type RecordExperimentResultInfo,
} from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { recordExperimentResult } from '../../../src/views/experiments/recordResult';

const status = {
  experimentId: 'lr',
  tests: [{ idea: 'cyclical-lr', version: 2, kb: null }],
  counts: { planned: 12, finished: 8 },
} as unknown as ExperimentStatus;

const recorded = (over: Partial<RecordExperimentResultInfo> = {}): RecordExperimentResultInfo => ({
  success: true,
  supported: true,
  message: 'Recorded result-1. It cites 8 runs.',
  resultId: 'result-1',
  runs: 8,
  experimentIncluded: true,
  attempts: [],
  ...over,
});

function setup(
  options: {
    statusAnswer?: unknown;
    record?: (...args: unknown[]) => Promise<RecordExperimentResultInfo>;
    values?: { outcome: string; statement: string; tests: string } | undefined;
  } = {},
) {
  const record = vi.fn(options.record ?? (() => Promise.resolve(recorded())));
  const { workspace, platform } = createTestWorkspace({
    registrations: [
      (registry) => {
        registry.register(
          ExperimentServiceKey,
          () =>
            ({
              status: () => Promise.resolve(options.statusAnswer ?? { ok: true, value: status }),
            }) as never,
        );
        registry.register(ExperimentResultRecorderKey, () => ({ record }) as never);
      },
    ],
  });
  platform.prompts.lenient();
  const forms: unknown[] = [];
  const opened: string[] = [];
  const deps = {
    workspace,
    form: (data: unknown) => (
      forms.push(data),
      Promise.resolve(
        'values' in options
          ? options.values
          : { outcome: 'supports', statement: ' It helps. ', tests: '' },
      )
    ),
    openKnowledgeBase: (route: string) => void opened.push(route),
  };
  const notices = () => platform.prompts.callsOf('notify').map((c) => JSON.stringify(c.args));
  return { deps, record, forms, notices, platform, opened };
}

describe('recordExperimentResult', () => {
  it('shows the form with the idea version and the finished and planned runs, with the four outcomes', async () => {
    const { deps, forms } = setup();
    await recordExperimentResult(deps, 'lr');
    expect(forms).toEqual([
      {
        experimentId: 'lr',
        idea: 'cyclical-lr@2',
        finished: 8,
        planned: 12,
        outcomes: ['supports', 'contradicts', 'mixed', 'inconclusive'],
      },
    ]);
  });

  it('records what the form returned and offers to discuss the result', async () => {
    const { deps, record, notices } = setup();
    await recordExperimentResult(deps, 'lr');
    expect(record.mock.calls[0]?.slice(0, 4)).toEqual(['lr', 'supports', ' It helps. ', '']);
    const text = notices().join('\n');
    expect(text).toContain('Result recorded: Recorded result-1. It cites 8 runs.');
    expect(text).toContain('Discuss this result');
  });

  it('says when an older acadus-kb stored the result without the experiment block', async () => {
    const { deps, notices } = setup({
      record: () => Promise.resolve(recorded({ experimentIncluded: false })),
    });
    await recordExperimentResult(deps, 'lr');
    expect(notices().join()).toContain(
      'this acadus-kb is older and stored it without the experiment block',
    );
  });

  it('records nothing when the form is dismissed', async () => {
    const { deps, record, notices } = setup({ values: undefined });
    await recordExperimentResult(deps, 'lr');
    expect(record).not.toHaveBeenCalled();
    expect(notices()).toEqual([]);
  });

  it('shows the status error and does not open the form when acadus-exp does not answer', async () => {
    const { deps, forms, notices } = setup({
      statusAnswer: { ok: false, error: 'acadus-exp is not installed.', code: null },
    });
    await recordExperimentResult(deps, 'lr');
    expect(forms).toEqual([]);
    expect(notices().join()).toContain('Experiment lr: acadus-exp is not installed.');
  });

  it('reports a refusal of the recorder as an error and a failed record with its message', async () => {
    const refused = setup({
      record: () =>
        Promise.reject(new ExperimentResultError('The experiment has unfinished runs.')),
    });
    await recordExperimentResult(refused.deps, 'lr');
    expect(refused.notices().join()).toContain('Experiments: The experiment has unfinished runs.');
    expect(refused.notices().join()).not.toContain('Discuss');
    const failed = setup({
      record: () =>
        Promise.resolve(
          recorded({ success: false, resultId: undefined, message: 'acadus-kb refused it.' }),
        ),
    });
    await recordExperimentResult(failed.deps, 'lr');
    expect(failed.notices().join()).toContain('Experiments: acadus-kb refused it.');
    const unsupported = setup({
      record: () =>
        Promise.resolve(
          recorded({
            supported: false,
            resultId: undefined,
            message: 'Needs the ideation extension.',
          }),
        ),
    });
    await recordExperimentResult(unsupported.deps, 'lr');
    expect(unsupported.notices().join()).toContain('Needs the ideation extension.');
  });

  it('lets an unexpected failure through', async () => {
    const { deps } = setup({ record: () => Promise.reject(new Error('disk gone')) });
    await expect(recordExperimentResult(deps, 'lr')).rejects.toThrow('disk gone');
  });

  it('tells a success without a result id as a plain notice', async () => {
    const { deps, notices } = setup({
      record: () => Promise.resolve(recorded({ resultId: undefined, message: 'Done.' })),
    });
    await recordExperimentResult(deps, 'lr');
    expect(notices().join()).toContain('Experiments: Done.');
    expect(notices().join()).not.toContain('Discuss');
  });
});
