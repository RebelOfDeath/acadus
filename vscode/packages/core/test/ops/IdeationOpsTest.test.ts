import { registerConfigServices } from '../../src/config';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ToolError, createWorkspaceResolver } from '../../src';
import { IdeationOps } from '../../src/ops/IdeationOps';
import { KbTabOpenerKey } from '../../src/ops/seams';
import { registerOpsServices } from '../../src/ops/register';
import { TOOL_HANDLERS } from '../../src/ops/tools';
import { Toolbox } from '../../src/ops/Toolbox';
import { TOOL_SPECS } from '../../src/ops/toolSpecs';
import { registerKbServices } from '../../src/kb';
import { registerIdeationServices } from '../../src/ideation';
import { registerRecordServices } from '../../src/records';
import { registerTrajectoryServices } from '../../src/trajectory';
import type { FakeAcadusKb, FakeAcadusKbOptions } from '../../src/testing';
import { type KbTestWorkspace, kbWorkspace } from '../kb/support';
import { expectResultShape } from './resultShape';

const IDEA = 'idea-trust-calibration-probe-k3x5q2';
const RUN = 'calibration-2026-10-19T09-14-22-481';

function runRecord(tests: { idea: string; version: number }[]): object {
  const at = '2026-10-19T09:14:22.481Z';
  return {
    schema_version: 2,
    run_id: RUN,
    producer_id: 'calibration',
    runner: 'acadus-exp',
    state: 'finished',
    state_history: [{ state: 'finished', at }],
    timestamp: at,
    script: 'scripts/calibration.py',
    inputs: ['data/sessions.csv'],
    artifacts: [{ id: 'calibration_plot', kind: 'figure', path: 'out/calibration.png' }],
    exit_code: 0,
    duration_ms: 8120,
    inputs_hash: `sha256:${'9f'.repeat(32)}`,
    outputs_hash: { calibration_plot: `sha256:${'77'.repeat(32)}` },
    produced_at_commit: '3f1c9a7b52e04d8a6c1f90b3e7d2a4c58b6e0f19',
    produced_at: '2026-10-19T09:14:30.002Z',
    produced_dirty: false,
    in_git: true,
    tests: tests.map((t) => ({ kb: null, ...t })),
  };
}

async function setup(
  options: {
    fake?: FakeAcadusKbOptions;
    tests?: { idea: string; version: number }[];
    kb?: boolean;
  } = {},
): Promise<{ t: KbTestWorkspace; fake: FakeAcadusKb; ops: IdeationOps; opened: string[] }> {
  const opened: string[] = [];
  const t = await kbWorkspace({
    fake: { version: '2.0.0', ...(options.fake ?? {}) },
    registrations: [
      registerOpsServices,
      registerConfigServices,
      registerKbServices,
      registerTrajectoryServices,
      registerIdeationServices,
      registerRecordServices,
      (registry) =>
        registry.register(KbTabOpenerKey, () => ({
          openKnowledgeBase: (route) => void opened.push(route),
          openTrajectory: () => undefined,
        })),
    ],
  });
  await mkdir(path.join(t.root, '.acadus', 'runs'), { recursive: true });
  await writeFile(
    path.join(t.root, '.acadus', 'runs', `${RUN}.json`),
    JSON.stringify(runRecord(options.tests ?? [])),
  );
  if (options.kb !== false) {
    await mkdir(path.join(t.root, 'literature'), { recursive: true });
    await writeFile(path.join(t.root, 'literature', 'acadus-kb.toml'), '[kb]\nname = "t"\n');
  }
  return { t, fake: t.fake, ops: new IdeationOps(t.workspace), opened };
}

async function toolFailure(run: () => Promise<unknown>): Promise<ToolError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError);
    return error as ToolError;
  }
  throw new Error('expected a tool error');
}

const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );

async function lastCall(fake: FakeAcadusKb): Promise<string[]> {
  return (await fake.calls()).at(-1) ?? [];
}

describe('IdeationOpsTest', () => {
  it('testExportRunWritesTheFileAndSummarizesIt', async () => {
    const { t, ops } = await setup();

    const info = await ops.exportRun(RUN);

    expectResultShape('acadus_export_run', info);
    expect(info.path).toBe(`.acadus/exports/${RUN}.json`);
    expect(await exists(path.join(t.root, info.path))).toBe(true);
    expect(info.format).toBe('acadus-run/2');
    expect(info.state).toBe('finished');
    expect(info.producerId).toBe('calibration');
    expect(info.runId).toBe(RUN);
    expect(info.succeeded).toBe(true);
    expect(info.artifacts).toEqual(['calibration_plot']);
    expect(info.commit).toBe('3f1c9a7b52e04d8a6c1f90b3e7d2a4c58b6e0f19');
    expect(info.tests).toEqual([]);
    expect(info.bytes).toBeGreaterThan(100);
  });

  it('exports the version 1 format on request, which has no state', async () => {
    const { ops } = await setup({ tests: [{ idea: IDEA, version: 2 }] });
    const info = await ops.exportRun(RUN, 'acadus-run/1');
    expectResultShape('acadus_export_run', info);
    expect(info.format).toBe('acadus-run/1');
    expect(info.state).toBeNull();
    expect(info.tests).toEqual([{ kb: null, idea: IDEA, version: 2 }]);
  });

  it('testExportRunRefusesAnUnknownRunWithTheReason', async () => {
    const { ops } = await setup();
    expect((await toolFailure(() => ops.exportRun('nope-1'))).message).toContain('No run');
  });

  it('refuses a run id that tries to leave the runs folder', async () => {
    const { ops } = await setup();
    await toolFailure(() => ops.exportRun('../../etc/passwd'));
  });

  it('testExportRunNeedsAnAcadusProject', async () => {
    const { t, ops } = await setup();
    await rm(path.join(t.root, '.acadus'), { recursive: true });
    expect((await toolFailure(() => ops.exportRun(RUN))).message).toContain(
      'not an Acadus project yet',
    );
  });

  it('testRecordResultExportsAndRunsTheCliWithTheRightArguments', async () => {
    const { t, fake, ops } = await setup();

    const res = await ops.recordResult(
      RUN,
      'Supports',
      ' Calibration error fell by a third. ',
      `${IDEA}@1`,
    );

    expect(res.message).toBe('Recorded result-fake-nk2cvj.');
    expect(res.success && res.supported).toBe(true);
    expect(res.resultId).toBe('result-fake-nk2cvj');
    expect(res.next).toContain('acadus_discuss_result');
    expect(res.exportPath).toBe(`.acadus/exports/${RUN}.json`);
    expect(res.acadusKbResult).toContain('"status_proposal"');
    expect(await lastCall(fake)).toEqual([
      '--kb',
      path.join(t.root, 'literature'),
      '-q',
      'ideation',
      'result',
      'add',
      `--run=${path.join(t.root, '.acadus', 'exports', `${RUN}.json`)}`,
      '--outcome=supports',
      '--statement=Calibration error fell by a third.',
      `--tests=${IDEA}@1`,
    ]);
  });

  it('testRecordResultSendsTheVersion2ExportWhenAcadusKbReadsIt', async () => {
    const { fake, ops } = await setup();
    const res = await ops.recordResult(RUN, 'supports', 'S', `${IDEA}@1`);
    expect(res.exportFormat).toBe('acadus-run/2');
    expect(await fake.exportFormats()).toEqual(['acadus-run/2']);
  });

  it('testRecordResultFallsBackToVersion1ForAnAcadusKbThatDoesNotKnowVersion2', async () => {
    const { t, fake, ops } = await setup({ fake: { runExport2: false } });

    const res = await ops.recordResult(RUN, 'supports', 'S', `${IDEA}@1`);

    expect(res.success).toBe(true);
    expect(res.exportFormat).toBe('acadus-run/1');
    expect(await fake.exportFormats()).toEqual(['acadus-run/2', 'acadus-run/1']);
    const written = JSON.parse(await readFile(path.join(t.root, res.exportPath ?? ''), 'utf8')) as {
      format: string;
    };
    expect(written.format).toBe('acadus-run/1');
  });

  it('testAnotherFailureIsNotRetriedAsVersion1', async () => {
    const { fake, ops } = await setup();
    const res = await ops.recordResult(RUN, 'supports', 'FAIL please', '');
    expect(res.success).toBe(false);
    expect(res.exportFormat).toBe('acadus-run/2');
    expect(await fake.exportFormats()).toEqual(['acadus-run/2']);
  });

  it('testAnExplicitVersionIsUsedAsGivenAndNotRetried', async () => {
    const { fake, ops } = await setup();
    const res = await ops.recordResult(
      RUN,
      'supports',
      'S',
      `${IDEA}@1`,
      undefined,
      'acadus-run/1',
    );
    expect(res.success).toBe(true);
    expect(await fake.exportFormats()).toEqual(['acadus-run/1']);
    expect((await ops.exportRun(RUN, 'acadus-run/1')).format).toBe('acadus-run/1');
  });

  it('testRecordResultWithoutTestsLeavesTheFlagOutAndUsesTheRecordsDeclaration', async () => {
    const { fake, ops } = await setup({ tests: [{ idea: IDEA, version: 3 }] });
    const res = await ops.recordResult(RUN, 'mixed', 'Unclear.', '');
    expect(res.success).toBe(true);
    expect((await lastCall(fake)).some((a) => a.startsWith('--tests'))).toBe(false);
    expect(res.acadusKbResult).toContain(`"tests_ref":"${IDEA}@3"`);
  });

  it('testStatementsThatStartWithADashReachTheCliIntact', async () => {
    const { fake, ops } = await setup({ tests: [{ idea: IDEA, version: 1 }] });
    for (const statement of ['-0.3 on the error', '--x', '-']) {
      const res = await ops.recordResult(RUN, 'supports', statement, '');
      expect(res.success, `${statement}: ${res.message}`).toBe(true);
      expect(await fake.lastStatement()).toBe(statement);
      expect(await lastCall(fake)).toContain(`--statement=${statement}`);
    }
  });

  it('testTheLongFormOfTestsIsPassedAsGiven', async () => {
    const { fake, ops } = await setup();
    const long = `acadus-kb:kb-2v1a5886hregby94f0xway64b8/${IDEA}@2`;
    const res = await ops.recordResult(RUN, 'supports', 'S', long);
    expect(res.success).toBe(true);
    expect(await lastCall(fake)).toContain(`--tests=${long}`);
  });

  it('testTheConfirmationNamesTheIdeaVersionsAndTheProposal', async () => {
    const { ops } = await setup({ tests: [{ idea: IDEA, version: 3 }] });

    const fromRecord = await ops.confirmationDetails(RUN, 'supports', 'It held.', '');
    const given = await ops.confirmationDetails(RUN, 'supports', 'It held.', `${IDEA}@5`);

    expect(fromRecord).toContain(`${IDEA}@3`);
    expect(fromRecord).toContain('status proposal for a person to decide');
    expect(fromRecord).toContain('It held.');
    expect(given).toContain(`${IDEA}@5`);
    expect(given).not.toContain(`${IDEA}@3`);
    expect(
      (await toolFailure(() => ops.confirmationDetails('nope-1', 'supports', 'S', ''))).message,
    ).toContain('No run');
  });

  it('testAFailureOfTheCliIsReportedWithItsReason', async () => {
    const { ops } = await setup();
    const res = await ops.recordResult(RUN, 'supports', 'FAIL please', '');
    expect(res.success).toBe(false);
    expect(res.supported).toBe(true);
    expect(res.message).toContain('the run did not pass');
    expect(res.resultId).toBeUndefined();
  });

  it('testCommandAndServerConnectionsAreNotSupportedAndNothingIsWritten', async () => {
    const { t, fake, ops } = await setup();
    for (const kind of ['command', 'server']) {
      await t.settings.update('acadus.knowledgeBase.connection', kind as never, 'workspace');
      const res = await ops.recordResult(RUN, 'supports', 'S', '');
      expect(res.success, kind).toBe(false);
      expect(res.supported, kind).toBe(false);
      expect(res.message).toContain(kind);
      expect(res.message).toContain('local folder');
    }
    expect(await exists(path.join(t.root, '.acadus', 'exports', `${RUN}.json`))).toBe(false);
    expect((await fake.calls()).filter((c) => c.includes('result'))).toEqual([]);
  });

  it('testAnAcadusKbWithoutIdeationIsNotSupported', async () => {
    const { fake, ops } = await setup({ fake: { ideation: false } });
    const res = await ops.recordResult(RUN, 'supports', 'S', '');
    expect(res.supported).toBe(false);
    expect(res.message).toContain('ideation');
    expect(res.message).toContain('uv tool upgrade');
    expect((await fake.calls()).filter((c) => c.includes('result'))).toEqual([]);
  });

  it('testArgumentsAreChecked', async () => {
    const { ops } = await setup();
    await toolFailure(() => ops.recordResult(RUN, 'great', 'S', ''));
    await toolFailure(() => ops.recordResult(RUN, 'supports', '  ', ''));
    await toolFailure(() => ops.recordResult(RUN, 'supports', 'S', '--evil@1'));
    await toolFailure(() => ops.recordResult(RUN, 'supports', 'S', `${IDEA}@0`));
    expect((await toolFailure(() => ops.recordResult(RUN, 'maybe', 'S', ''))).message).toBe(
      "Unknown outcome 'maybe'. Use one of: supports, contradicts, mixed, inconclusive.",
    );
  });

  it('testMissingKnowledgeBaseFolderIsAToolError', async () => {
    const { ops } = await setup({ kb: false });
    await toolFailure(() => ops.recordResult(RUN, 'supports', 'S', ''));
  });
});

describe('Ideation tools through the toolbox', () => {
  async function box(options: { brave?: boolean } = {}) {
    const s = await setup();
    const toolbox = new Toolbox({
      specs: TOOL_SPECS,
      handlers: TOOL_HANDLERS,
      resolver: createWorkspaceResolver(
        () => [s.t.workspace],
        () => undefined,
      ),
      braveMode: () => options.brave === true,
    });
    return { ...s, toolbox, prompts: s.t.platform.prompts };
  }

  it('acadus_export_run: empty format means /2, an unknown format is refused with the Kotlin text', async () => {
    const { toolbox } = await box();
    const ok = await toolbox.call('acadus_export_run', { runId: RUN });
    expect(ok.isError).toBe(false);
    expectResultShape('acadus_export_run', JSON.parse(ok.text));
    expect((JSON.parse(ok.text) as { format: string }).format).toBe('acadus-run/2');

    const older = await toolbox.call('acadus_export_run', { runId: RUN, format: ' acadus-run/1 ' });
    expect((JSON.parse(older.text) as { format: string }).format).toBe('acadus-run/1');

    expect(await toolbox.call('acadus_export_run', { runId: RUN, format: 'acadus-run/9' })).toEqual(
      {
        text: "Unknown export format 'acadus-run/9'. Use acadus-run/2 or acadus-run/1.",
        isError: true,
      },
    );
  });

  it('acadus_record_result asks with the idea versions, then records and offers the discussion', async () => {
    const { toolbox, prompts, opened } = await box();
    prompts.willConfirm(true);
    prompts.willNotify(undefined);

    const outcome = await toolbox.call('acadus_record_result', {
      runId: RUN,
      outcome: 'supports',
      statement: 'It held.',
      tests: `${IDEA}@4`,
    });

    expect(outcome.isError).toBe(false);
    const result = JSON.parse(outcome.text) as Record<string, unknown>;
    expectResultShape('acadus_record_result', result);
    expect(result['resultId']).toBe('result-fake-nk2cvj');
    const confirm = prompts.calls.find((c) => c.method === 'confirm')?.args as {
      title: string;
      message: string;
    };
    expect(confirm.title).toBe('Acadus: record a result in the knowledge base');
    expect(confirm.message).toContain(`${IDEA}@4`);
    expect(prompts.progress[0]?.options.title).toBe('Acadus: recording a result');
    expect(opened).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(prompts.calls.some((c) => c.method === 'notify')).toBe(true);
  });

  it('a Deny records nothing', async () => {
    const { toolbox, prompts, fake } = await box();
    prompts.willConfirm(false);
    const outcome = await toolbox.call('acadus_record_result', {
      runId: RUN,
      outcome: 'supports',
      statement: 'S',
    });
    expect(outcome).toEqual({
      text: 'The user declined: record a result in the knowledge base.',
      isError: true,
    });
    expect((await fake.calls()).filter((c) => c.includes('result'))).toEqual([]);
  });

  it('an unknown run is refused before anything is asked, and so is an unknown outcome after Allow', async () => {
    const { toolbox, prompts } = await box();
    const unknown = await toolbox.call('acadus_record_result', {
      runId: 'nope-1',
      outcome: 'supports',
      statement: 'S',
    });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('No run');
    expect(prompts.calls).toHaveLength(0);

    prompts.willConfirm(true);
    const bad = await toolbox.call('acadus_record_result', {
      runId: RUN,
      outcome: 'maybe',
      statement: 'S',
    });
    expect(bad.text).toBe(
      "Unknown outcome 'maybe'. Use one of: supports, contradicts, mixed, inconclusive.",
    );
  });

  it('a failed result offers no discussion and reports the reason as a result', async () => {
    const { toolbox, prompts } = await box({ brave: true });
    const outcome = await toolbox.call('acadus_record_result', {
      runId: RUN,
      outcome: 'supports',
      statement: 'FAIL please',
    });
    expect(outcome.isError).toBe(false);
    const result = JSON.parse(outcome.text) as { success: boolean; resultId: string | null };
    expect(result.success).toBe(false);
    expect(result.resultId).toBeNull();
    expect(prompts.calls.some((c) => c.method === 'notify')).toBe(false);
  });
});
