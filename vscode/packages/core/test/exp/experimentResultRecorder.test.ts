import { chmod, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addArguments,
  ExperimentResultError,
  ExperimentResultRecorderKey,
  ResultKnowledgeBaseKey,
  type ExperimentResultRecorder,
} from '../../src/exp';
import { KnowledgeBaseServiceKey } from '../../src/kb/KnowledgeBaseService';
import { discussResultHint } from '../../src/trajectory/DiscussResult';
import { createExpHarness, type ExpHarness } from './support/harness';
import { FakeResultKb, type FakeResultKbOptions } from './support/FakeResultKb';
import * as fixtures from './support/ExperimentFixtures';
import { FAST_POLICY, expRegistrations } from './support/setup';

let h: ExpHarness;
const ideaAt = `${fixtures.IDEA}@2`;

async function setup(kb?: FakeResultKbOptions): Promise<FakeResultKb> {
  const fake = new FakeResultKb(kb);
  h = await createExpHarness({
    registrations: [
      ...expRegistrations(FAST_POLICY),
      (registry) => registry.register(ResultKnowledgeBaseKey, () => fake),
    ],
  });
  await h.fake.experiment('sweep', fixtures.complete());
  return fake;
}

afterEach(async () => {
  await h.dispose();
});

const recorder = (): ExperimentResultRecorder => h.workspace.get(ExperimentResultRecorderKey);
const exportCalls = async () =>
  (await h.fake.callsTo('experiment')).filter((c) => c.includes('export'));
/** The arguments after `add` of the last call, as the plugin's test reads them. */
const addCall = (kb: FakeResultKb) => kb.calls.at(-1)!;

describe('the confirmation for an agent (IDX-21)', () => {
  beforeEach(async () => {
    await setup();
  });

  it('testTheConfirmationNamesTheIdeaVersionAndTheNumberOfRuns', async () => {
    const text = await recorder().confirmationDetails('sweep', 'supports', 'Depth 4 wins.', '');
    expect(text).toContain("experiment 'sweep' (4 finished runs)");
    expect(text).toContain(`'supports' result testing ${ideaAt}`);
    expect(text).toContain('Depth 4 wins.');
    expect(text).toContain('status proposal');
    expect(text).toBe(
      `An AI agent wants to record experiment 'sweep' (4 finished runs) as one 'supports' result testing ${ideaAt} in the knowledge base: Depth 4 wins.\nacadus-kb will file a status proposal for a person to decide; the idea's status is not changed.`,
    );
    expect(
      await recorder().confirmationDetails('sweep', 'supports', 'S', 'idea-other-aaaaaa@3'),
    ).toContain('idea-other-aaaaaa@3');
  });

  it('names the export when the experiment declares no idea', async () => {
    await h.fake.experiment('plain', {
      producer: 'train',
      statuses: [fixtures.completeStatus],
      tests: [],
    });
    await h.fake.experiment('plain', {
      producer: 'train',
      statuses: [{ ...fixtures.completeStatus, tests: [] }],
    });
    expect(await recorder().confirmationDetails('plain', 'mixed', 'S', '  ')).toContain(
      'testing the idea version the export names (the experiment declares none)',
    );
  });

  it('testTheConfirmationRefusesAnUnknownExperiment', async () => {
    await expect(recorder().confirmationDetails('nope', 'supports', 'S', '')).rejects.toThrow(
      ExperimentResultError,
    );
    await expect(recorder().confirmationDetails('nope', 'supports', 'S', '')).rejects.toThrow(
      /nope/,
    );
  });
});

describe('recording (IDX-20)', () => {
  it('testRecordingExportsThenRunsThePrintedCommandWithEveryValueAsFlagEqualsValue', async () => {
    const kb = await setup();
    const info = await recorder().record('sweep', 'Supports', ' -0.3 on the error ', '');
    expect(info.success).toBe(true);
    expect(info.resultId).toBe('result-fake-nk2cvj');
    expect(info.next).toBe(discussResultHint('result-fake-nk2cvj'));
    expect(info.next).toContain('acadus_discuss_result');
    expect(info.runs).toBe(2);
    expect(info.experimentIncluded).toBe(true);
    expect(info.exportFormat).toBe('acadus-run/2');
    expect(info.attempts).toEqual(['acadus-run/2 with the experiment bundle']);
    expect(info.bundlePath).toBe('.acadus/exports/sweep/bundle.json');
    expect(info.acadusKbResult).toContain('"result-fake-nk2cvj"');
    expect(info.message).toBe('Recorded result-fake-nk2cvj.');
    const call = addCall(kb);
    expect(call[0]).toBe(`--tests=${ideaAt}`);
    expect(call[1]).toBe('--outcome=supports');
    expect(call[2]).toBe('--statement=-0.3 on the error');
    expect(call.filter((a) => a.startsWith('--run='))).toHaveLength(2);
    expect(call.at(-1)!.startsWith('--experiment=') && call.at(-1)!.endsWith('bundle.json')).toBe(
      true,
    );
    expect(kb.runCounts).toEqual([2]);
    expect(kb.lastStatement).toBe('-0.3 on the error');
    const exported = (await exportCalls())[0]!;
    expect(exported).toContain('--outcome=supports');
    expect(exported).toContain('--statement=-0.3 on the error');
  });

  it('testTestsGivenByTheCallerReplaceTheOnesInTheExperimentFile', async () => {
    const kb = await setup();
    await recorder().record('sweep', 'mixed', 'S', 'idea-other-aaaaaa@3');
    expect(addCall(kb)[0]).toBe('--tests=idea-other-aaaaaa@3');
  });

  it('testAnAcadusKbWithoutTheBundleOptionGetsTheResultWithoutTheExperimentBlock', async () => {
    const kb = await setup({ experimentBundle: false });
    const info = await recorder().record('sweep', 'supports', 'S', '');
    expect(info.success).toBe(true);
    expect(info.experimentIncluded).toBe(false);
    expect(info.exportFormat).toBe('acadus-run/2');
    expect(info.attempts).toEqual([
      'acadus-run/2 with the experiment bundle',
      'acadus-run/2 without the experiment bundle',
    ]);
    expect(info.bundlePath).toBeUndefined();
    // The first call was refused for its --experiment; the second has none and still cites both runs.
    expect(kb.calls).toHaveLength(2);
    expect(addCall(kb).some((a) => a.startsWith('--experiment'))).toBe(false);
    expect(kb.runCounts).toEqual([2]);
    const exports = await exportCalls();
    expect(exports).toHaveLength(2);
    expect(exports.at(-1)).toContain('--omit-experiment');
    expect(exports.at(-1)).not.toContain('--run-format');
  });

  it('testAnAcadusKbThatReadsOnlyVersionOneGetsTheOlderExportAndNoBundle', async () => {
    const kb = await setup({ experimentBundle: false, runExport2: false });
    const info = await recorder().record('sweep', 'supports', 'S', '');
    expect(info.success).toBe(true);
    expect(info.experimentIncluded).toBe(false);
    expect(info.exportFormat).toBe('acadus-run/1');
    expect(info.attempts).toEqual([
      'acadus-run/2 with the experiment bundle',
      'acadus-run/2 without the experiment bundle',
      'acadus-run/1 without the experiment bundle',
    ]);
    expect(kb.formats.at(-1)).toBe('acadus-run/1');
    const last = (await exportCalls()).at(-1)!;
    expect(last).toContain('--omit-experiment');
    expect(last).toContain('--run-format');
    expect(last).toContain('acadus-run/1');
  });

  it('testAnAcadusKbThatKnowsTheBundleButNotVersionTwoFallsBackToVersionOne', async () => {
    const kb = await setup({ experimentBundle: true, runExport2: false });
    const info = await recorder().record('sweep', 'supports', 'S', '');
    expect(info.success).toBe(true);
    expect(info.attempts).toEqual([
      'acadus-run/2 with the experiment bundle',
      'acadus-run/1 without the experiment bundle',
    ]);
    expect(kb.formats.at(-1)).toBe('acadus-run/1');
  });

  it('testAnotherRefusalIsReportedAtOnceWithoutRetrying', async () => {
    await setup();
    const info = await recorder().record('sweep', 'supports', 'FAIL this', '');
    expect(info.success).toBe(false);
    expect(info.supported).toBe(true);
    expect(info.attempts).toHaveLength(1);
    expect(info.message).toContain('did not pass');
    expect(info.resultId).toBeUndefined();
  });

  it('testArgumentsAreCheckedBeforeAnythingRuns', async () => {
    await setup();
    await expect(recorder().record('sweep', 'great', 'S', '')).rejects.toThrow(
      /Unknown outcome 'great'. Use one of: supports, contradicts, mixed, inconclusive\./,
    );
    await expect(recorder().record('sweep', 'supports', '  ', '')).rejects.toThrow(
      /Pass the statement/,
    );
    await expect(recorder().record('sweep', 'supports', 'S', 'idea-x')).rejects.toThrow(
      /'tests' is <idea id>@<version>/,
    );
    expect(await h.fake.callsTo('experiment')).toHaveLength(0);
  });

  it('accepts the outcome in any case and the documented forms of tests', async () => {
    const kb = await setup();
    const kbId = `kb-${'0123456789abcdefghjkmnpqrs'}`;
    for (const tests of [`${fixtures.IDEA}@2`, `acadus-kb:${kbId}/${fixtures.IDEA}@12`]) {
      await expect(
        recorder().record('sweep', ' CONTRADICTS ', 'S', ` ${tests} `),
      ).resolves.toMatchObject({ success: true });
      expect(addCall(kb)[0]).toBe(`--tests=${tests}`);
    }
    for (const bad of [
      `${fixtures.IDEA}@0`,
      `${fixtures.IDEA}@`,
      'idea-x-k3x5q2',
      `acadus-kb:kb-short/${fixtures.IDEA}@1`,
      `${fixtures.IDEA}@01`,
    ]) {
      await expect(recorder().record('sweep', 'mixed', 'S', bad)).rejects.toThrow(/'tests' is/);
    }
  });

  it('testAnExperimentThatCannotBeExportedIsRefusedWithAcadusExpsReason', async () => {
    await setup();
    await h.fake.experiment('sweep', {
      producer: 'train',
      statuses: [fixtures.completeStatus],
      export_failure: {
        reason: "experiment 'sweep' has 2 planned runs that did not finish",
        code: 'experiment-incomplete',
      },
    });
    await expect(recorder().record('sweep', 'supports', 'S', '')).rejects.toThrow(/did not finish/);
  });

  it('testAKnowledgeBaseThatCannotTakeResultsIsReportedAsUnsupported', async () => {
    await setup({
      problem:
        'The installed acadus-kb 2.0.0 has no `ideation` command. Upgrade it with `uv tool upgrade acadus-kb`, then run `acadus-kb extensions enable ideation` in the knowledge base.',
    });
    const info = await recorder().record('sweep', 'supports', 'S', '');
    expect(info.success).toBe(false);
    expect(info.supported).toBe(false);
    expect(info.message).toContain('ideation');
    expect(await h.fake.callsTo('experiment')).toHaveLength(0);
  });

  it('testAnotherConnectionThanAFolderIsUnsupported', async () => {
    await setup({
      problem:
        "This project's knowledge base is reached by a command connection, and recording a result reads the run export from this machine, so it needs a local folder.",
    });
    const info = await recorder().record('sweep', 'supports', 'S', '');
    expect(info.supported).toBe(false);
    expect(await h.fake.calls()).toHaveLength(0);
  });

  it('a project with no knowledge base folder is refused before anything is exported', async () => {
    const kb = await setup({ present: false });
    await expect(recorder().record('sweep', 'supports', 'S', '')).rejects.toThrow(
      /no knowledge base/,
    );
    expect(kb.requirePresentCalls).toBe(1);
    expect(await h.fake.callsTo('experiment')).toHaveLength(0);
  });

  it('refuses when no knowledge base service is registered', async () => {
    h = await createExpHarness({ registrations: expRegistrations() });
    await expect(recorder().record('sweep', 'supports', 'S', '')).rejects.toThrow(
      /knowledge base is not available/,
    );
  });

  it('refuses when acadus-exp printed a command that is not result add', async () => {
    const kb = await setup();
    const printer = path.join(h.fake.dir, 'printer');
    await writeFile(
      printer,
      '#!/bin/sh\necho \'{"status": "success", "runs": 1, "argv": ["acadus-kb", "search", "x"]}\'\n',
    );
    await chmod(printer, 0o755);
    await h.platform.settings.update('acadus.runner.acadusExpExecutable', printer, 'workspace');
    await expect(recorder().record('sweep', 'supports', 'S', '')).rejects.toThrow(
      'acadus-exp printed a command this plugin cannot read: acadus-kb search x',
    );
    expect(kb.calls).toHaveLength(0);
  });

  it('a statement with spaces, quotes and non-ASCII letters survives the round trip', async () => {
    const kb = await setup();
    const statement = 'Tiefe 4 gewinnt: "größer" -0.3 & more; $HOME `x` 项目 🧪';
    await recorder().record('sweep', 'supports', statement, '');
    expect(addCall(kb)).toContain(`--statement=${statement}`);
    expect(kb.lastStatement).toBe(statement);
  });

  it('reports the bundle path relative to the project with forward slashes', async () => {
    await setup();
    const info = await recorder().record('sweep', 'supports', 'S', '');
    expect(info.bundlePath).toBe('.acadus/exports/sweep/bundle.json');
    expect(info.bundlePath).not.toContain(path.sep === '\\' ? '\\' : '\u0000');
  });

  it('an unrelated error of the knowledge base is not hidden', async () => {
    const kb = await setup();
    kb.recordResultWithArgs = () => Promise.reject(new TypeError('boom'));
    await expect(recorder().record('sweep', 'supports', 'S', '')).rejects.toThrow(TypeError);
  });

  it('a refusal of the knowledge base while recording is reported with its own message', async () => {
    const kb = await setup();
    kb.recordResultWithArgs = () => {
      const error = new Error('acadus-kb is not installed.');
      error.name = 'KnowledgeBaseError';
      return Promise.reject(error);
    };
    await expect(recorder().record('sweep', 'supports', 'S', '')).rejects.toThrow(
      ExperimentResultError,
    );
  });
});

describe('the knowledge base service of the workspace', () => {
  it('is used when nothing is registered under the recorder key', async () => {
    const kb = new FakeResultKb();
    h = await createExpHarness({
      registrations: [
        ...expRegistrations(FAST_POLICY),
        // Workstream C6's service has the three methods; here a double stands in for it under its own key.
        (registry) => registry.register(KnowledgeBaseServiceKey, () => kb as never),
      ],
    });
    await h.fake.experiment('sweep', fixtures.complete());
    const info = await h.workspace
      .get(ExperimentResultRecorderKey)
      .record('sweep', 'supports', 'S', '');
    expect(info.success).toBe(true);
    expect(kb.calls).toHaveLength(1);
  });
});

describe('the printed command is read flag by flag (IDX-20)', () => {
  it('testThePrintedCommandIsReadFlagByFlag', () => {
    const argv = [
      'acadus-kb',
      'ideation',
      'result',
      'add',
      '--tests',
      ideaAt,
      '--outcome',
      'supports',
      '--statement',
      '-1 point',
      '--run',
      '/a.json',
      '--run=/b.json',
      '--allow-failed-runs',
      '--experiment',
      '/bundle.json',
    ];
    expect(addArguments(argv, '', '')).toEqual([
      `--tests=${ideaAt}`,
      '--outcome=supports',
      '--statement=-1 point',
      '--run=/a.json',
      '--run=/b.json',
      '--allow-failed-runs',
      '--experiment=/bundle.json',
    ]);
    expect(
      addArguments(
        ['acadus-kb', 'ideation', 'result', 'add', '--outcome', 'x'],
        'idea-x-aaaaaa@1',
        '',
      ),
    ).toEqual(['--outcome=x', '--tests=idea-x-aaaaaa@1']);
    expect(addArguments(['acadus-kb', 'search', 'add'], '', '')).toBeNull();
  });

  it('replaces the statement when the caller gives one and keeps the printed one otherwise', () => {
    const argv = [
      'acadus-kb',
      'ideation',
      'result',
      'add',
      '--statement',
      'printed',
      '--outcome',
      'mixed',
    ];
    expect(addArguments(argv, '', 'mine')).toEqual(['--statement=mine', '--outcome=mixed']);
    expect(addArguments(argv, '', '')).toEqual(['--statement=printed', '--outcome=mixed']);
  });

  it('is null for a command that is not result add, without ideation, or cut off after a flag', () => {
    expect(addArguments([], '', '')).toBeNull();
    expect(addArguments(['acadus-kb', 'add'], '', '')).toBeNull();
    expect(addArguments(['acadus-kb', 'result', 'add'], '', '')).toBeNull();
    expect(
      addArguments(['acadus-kb', 'ideation', 'result', 'add', '--outcome'], '', ''),
    ).toBeNull();
  });

  it('keeps flags it does not know as they are, and a value that contains an equals sign', () => {
    expect(
      addArguments(
        [
          'acadus-kb',
          'ideation',
          'result',
          'add',
          '--statement=a=b=c',
          '--run',
          'x=y.json',
          '--verbose',
        ],
        '',
        '',
      ),
    ).toEqual(['--statement=a=b=c', '--run=x=y.json', '--verbose']);
  });
});
