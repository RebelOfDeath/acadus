import { registerConfigServices } from '../../src/config';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ToolError } from '../../src';
import { IdeationServiceKey, registerIdeationServices } from '../../src/ideation';
import { registerRecordServices } from '../../src/records';
import { registerKbServices } from '../../src/kb';
import type { FakeAcadusKb, FakeAcadusKbOptions } from '../../src/testing';
import { registerTrajectoryServices } from '../../src/trajectory';
import { type KbTestWorkspace, kbWorkspace } from '../kb/support';

const IDEA = 'idea-trust-calibration-probe-k3x5q2';
const RUN = 'calibration-2026-10-19T09-14-22-481';

/** The record of a finished run, with the fingerprint an export needs, as a run record of version 2. */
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
): Promise<{ t: KbTestWorkspace; fake: FakeAcadusKb }> {
  const t = await kbWorkspace({
    fake: { version: '2.0.0', ...(options.fake ?? {}) },
    registrations: [
      registerConfigServices,
      registerKbServices,
      registerTrajectoryServices,
      registerIdeationServices,
      registerRecordServices,
    ],
  });
  await mkdir(path.join(t.root, '.acadus', 'runs'), { recursive: true });
  await writeFile(
    path.join(t.root, '.acadus', 'runs', `${RUN}.json`),
    JSON.stringify(runRecord(options.tests ?? [{ idea: IDEA, version: 1 }])),
  );
  if (options.kb !== false) {
    await mkdir(path.join(t.root, 'literature'), { recursive: true });
    await writeFile(path.join(t.root, 'literature', 'acadus-kb.toml'), '[kb]\nname = "t"\n');
  }
  return { t, fake: t.fake };
}

const service = (t: KbTestWorkspace) => t.workspace.get(IdeationServiceKey);
const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );

async function lastResultAdd(fake: FakeAcadusKb): Promise<string[]> {
  const calls = (await fake.calls()).filter((c) => c.includes('result') && c.includes('add'));
  return calls.at(-1) ?? [];
}

/** Recording a run's result: the service level of `IdeationOpsTest`. */
describe('IdeationService.recordRunResult', () => {
  it('exports the run and runs the CLI with the right arguments', async () => {
    const { t, fake } = await setup();

    const res = await service(t).recordRunResult({
      runId: RUN,
      outcome: 'Supports',
      statement: ' Calibration error fell by a third. ',
      tests: `${IDEA}@1`,
    });

    expect(res.message).toBe('Recorded result-fake-nk2cvj.');
    expect(res.success && res.supported).toBe(true);
    expect(res.resultId).toBe('result-fake-nk2cvj');
    expect(res.next).toBe(
      'To discuss this result in a new ideation session, call acadus_discuss_result with resultId result-fake-nk2cvj.',
    );
    expect(res.exportPath).toBe(`.acadus/exports/${RUN}.json`);
    expect(res.acadusKbResult).toContain('"status_proposal"');
    const exportFile = path.join(t.root, '.acadus', 'exports', `${RUN}.json`);
    expect(await lastResultAdd(fake)).toEqual([
      '--kb',
      path.join(t.root, 'literature'),
      '-q',
      'ideation',
      'result',
      'add',
      `--run=${exportFile}`,
      '--outcome=supports',
      '--statement=Calibration error fell by a third.',
      `--tests=${IDEA}@1`,
    ]);
    expect(await exists(exportFile)).toBe(true);
  });

  it('sends the version 2 export when acadus-kb reads it', async () => {
    const { t, fake } = await setup();
    const res = await service(t).recordRunResult({
      runId: RUN,
      outcome: 'supports',
      statement: 'S',
      tests: `${IDEA}@1`,
    });
    expect(res.exportFormat).toBe('acadus-run/2');
    expect(await fake.exportFormats()).toEqual(['acadus-run/2']);
  });

  it('exports again as version 1 for an acadus-kb that does not know version 2', async () => {
    const { t, fake } = await setup({ fake: { runExport2: false } });

    const res = await service(t).recordRunResult({
      runId: RUN,
      outcome: 'supports',
      statement: 'S',
      tests: `${IDEA}@1`,
    });

    expect(res.success).toBe(true);
    expect(res.exportFormat).toBe('acadus-run/1');
    expect(await fake.exportFormats()).toEqual(['acadus-run/2', 'acadus-run/1']);
    const written = JSON.parse(await readFile(path.join(t.root, res.exportPath ?? ''), 'utf8')) as {
      format: string;
    };
    expect(written.format).toBe('acadus-run/1');
  });

  it('does not try version 1 for another failure', async () => {
    const { t, fake } = await setup();
    const res = await service(t).recordRunResult({
      runId: RUN,
      outcome: 'supports',
      statement: 'FAIL please',
    });
    expect(res.success).toBe(false);
    expect(res.supported).toBe(true);
    expect(res.message).toBe('result add: the run did not pass');
    expect(res.exportFormat).toBe('acadus-run/2');
    expect(res.exportPath).toBe(`.acadus/exports/${RUN}.json`);
    expect(res.resultId).toBeUndefined();
    expect(await fake.exportFormats()).toEqual(['acadus-run/2']);
  });

  it('uses an explicit format as given and does not retry', async () => {
    const { t, fake } = await setup({ fake: { runExport2: false } });
    const first = await service(t).recordRunResult({
      runId: RUN,
      outcome: 'supports',
      statement: 'S',
      format: 'acadus-run/2',
    });
    expect(first.success).toBe(false);
    expect(first.message).toContain('unknown run export format');
    const second = await service(t).recordRunResult({
      runId: RUN,
      outcome: 'supports',
      statement: 'S',
      format: 'acadus-run/1',
    });
    expect(second.success).toBe(true);
    expect(await fake.exportFormats()).toEqual(['acadus-run/2', 'acadus-run/1']);
  });

  it('leaves --tests out without tests and lets the record name the idea version', async () => {
    const { t, fake } = await setup({ tests: [{ idea: IDEA, version: 3 }] });
    const res = await service(t).recordRunResult({
      runId: RUN,
      outcome: 'mixed',
      statement: 'Unclear.',
    });
    expect(res.success).toBe(true);
    expect((await lastResultAdd(fake)).some((a) => a.startsWith('--tests'))).toBe(false);
    // The fake took the idea version from the export's tests, which the record carried.
    expect(res.acadusKbResult).toContain(`"tests_ref":"${IDEA}@3"`);
  });

  it('lets statements that start with a dash reach the CLI intact', async () => {
    const { t, fake } = await setup();
    for (const statement of ['-0.3 on the error', '--x', '-']) {
      const res = await service(t).recordRunResult({ runId: RUN, outcome: 'supports', statement });
      expect(res.success, `${statement}: ${res.message}`).toBe(true);
      expect(await fake.lastStatement()).toBe(statement);
      expect(await lastResultAdd(fake)).toContain(`--statement=${statement}`);
    }
  });

  it('repeats the command with the git user when acadus-kb asks who is acting', async () => {
    const { t, fake } = await setup();
    execFileSync('git', ['init', '-q'], { cwd: t.root });
    execFileSync('git', ['config', 'user.email', 'dev@example.org'], { cwd: t.root });

    const res = await service(t).recordRunResult({
      runId: RUN,
      outcome: 'supports',
      statement: 'NOUSER and so on',
    });

    expect(res.success).toBe(true);
    const adds = (await fake.calls()).filter((c) => c.includes('add'));
    expect(adds).toHaveLength(2);
    expect(adds[0]?.some((a) => a.startsWith('--user'))).toBe(false);
    expect(adds[1]?.at(-1)).toBe('--user=dev@example.org');
  });

  it('reports the refusal when there is no git user either', async () => {
    const { t } = await setup();
    execFileSync('git', ['init', '-q'], { cwd: t.root });
    execFileSync('git', ['config', 'user.email', ''], { cwd: t.root });
    const res = await service(t).recordRunResult({
      runId: RUN,
      outcome: 'supports',
      statement: 'NOUSER',
    });
    expect(res.success).toBe(false);
    expect(res.message).toContain('who is acting?');
  });

  it('passes the long form of tests as given', async () => {
    const { t, fake } = await setup();
    const long = `acadus-kb:kb-2v1a5886hregby94f0xway64b8/${IDEA}@2`;
    const res = await service(t).recordRunResult({
      runId: RUN,
      outcome: 'supports',
      statement: 'S',
      tests: long,
    });
    expect(res.success).toBe(true);
    expect(await lastResultAdd(fake)).toContain(`--tests=${long}`);
  });

  it('keeps statements with unicode, quotes and line breaks as they are', async () => {
    const { t, fake } = await setup();
    const statement = 'Fehler fiel um ⅓ ("etwa") \u2013 项目 🧪\nzweite Zeile';
    const res = await service(t).recordRunResult({ runId: RUN, outcome: 'supports', statement });
    expect(res.success).toBe(true);
    expect(await fake.lastStatement()).toBe(statement);
  });

  it('reports command and server connections as unsupported and writes nothing', async () => {
    for (const kind of ['command', 'server'] as const) {
      const { t, fake } = await setup();
      await t.settings.update('acadus.knowledgeBase.connection', kind, 'workspace');

      const res = await service(t).recordRunResult({
        runId: RUN,
        outcome: 'supports',
        statement: 'S',
      });

      expect(res.success, kind).toBe(false);
      expect(res.supported, kind).toBe(false);
      expect(res.message).toContain(kind);
      expect(res.message).toContain('local folder');
      expect(await exists(path.join(t.root, '.acadus', 'exports', `${RUN}.json`))).toBe(false);
      expect((await fake.calls()).some((c) => c.includes('result'))).toBe(false);
    }
  });

  it('reports an acadus-kb without ideation as unsupported', async () => {
    const { t, fake } = await setup({ fake: { ideation: false } });
    const res = await service(t).recordRunResult({
      runId: RUN,
      outcome: 'supports',
      statement: 'S',
    });
    expect(res.supported).toBe(false);
    expect(res.message).toContain('ideation');
    expect(res.message).toContain('uv tool upgrade');
    expect((await fake.calls()).some((c) => c.includes('"result"') || c.includes('result'))).toBe(
      false,
    );
  });

  it('reports an acadus-kb that is too old as unsupported', async () => {
    const { t } = await setup({ fake: { version: '1.0.0' } });
    const res = await service(t).recordRunResult({
      runId: RUN,
      outcome: 'supports',
      statement: 'S',
    });
    expect(res.supported).toBe(false);
    expect(res.message).toContain('too old');
  });

  it('checks its arguments before anything else', async () => {
    const { t } = await setup();
    const refuse = async (
      request: Parameters<ReturnType<typeof service>['recordRunResult']>[0],
    ) => {
      const error = await service(t)
        .recordRunResult(request)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ToolError);
      return (error as Error).message;
    };
    expect(await refuse({ runId: RUN, outcome: 'great', statement: 'S' })).toBe(
      "Unknown outcome 'great'. Use one of: supports, contradicts, mixed, inconclusive.",
    );
    expect(await refuse({ runId: RUN, outcome: 'supports', statement: '  ' })).toBe(
      "Pass the statement: what the run showed, in a person's words.",
    );
    const tests =
      "'tests' is <idea id>@<version>, for example idea-trust-calibration-probe-k3x5q2@2, or acadus-kb:<kb id>/<idea id>@<version>.";
    expect(
      await refuse({ runId: RUN, outcome: 'supports', statement: 'S', tests: '--evil@1' }),
    ).toBe(tests);
    expect(
      await refuse({ runId: RUN, outcome: 'supports', statement: 'S', tests: `${IDEA}@0` }),
    ).toBe(tests);
    expect(
      await refuse({ runId: RUN, outcome: 'supports', statement: 'S', tests: `${IDEA}@01` }),
    ).toBe(tests);
    expect(
      await refuse({ runId: RUN, outcome: 'supports', statement: 'S', tests: `${IDEA}@1 --x` }),
    ).toBe(tests);
    expect(
      await refuse({ runId: RUN, outcome: 'supports', statement: 'S', tests: 'idea-short-abc@1' }),
    ).toBe(tests);
  });

  it('takes the four outcomes in any case', async () => {
    const { t, fake } = await setup();
    for (const outcome of ['SUPPORTS', 'Contradicts', ' mixed ', 'inconclusive']) {
      expect(
        (await service(t).recordRunResult({ runId: RUN, outcome, statement: 'S' })).success,
      ).toBe(true);
    }
    const outcomes = (await fake.calls())
      .filter((c) => c.includes('add'))
      .map((c) => c.find((a) => a.startsWith('--outcome=')));
    expect(outcomes).toEqual([
      '--outcome=supports',
      '--outcome=contradicts',
      '--outcome=mixed',
      '--outcome=inconclusive',
    ]);
  });

  it('lets the error of the exporter through for an unknown run, and calls no CLI', async () => {
    const { t, fake } = await setup();
    await expect(
      service(t).recordRunResult({ runId: 'nope-1', outcome: 'supports', statement: 'S' }),
    ).rejects.toThrow("No run 'nope-1'");
    expect((await fake.calls()).some((c) => c.includes('add'))).toBe(false);
  });

  it('turns a missing knowledge base folder into a tool error', async () => {
    const { t } = await setup({ kb: false });
    const error = await service(t)
      .recordRunResult({ runId: RUN, outcome: 'supports', statement: 'S' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as Error).message).toContain('This project has no knowledge base at literature/');
  });

  it('trims the run id', async () => {
    const { t } = await setup();
    expect(
      (
        await service(t).recordRunResult({
          runId: `  ${RUN}\n`,
          outcome: 'supports',
          statement: 'S',
        })
      ).success,
    ).toBe(true);
  });
});

describe('IdeationService.confirmationDetails', () => {
  it('names the idea versions of the record and says a status proposal follows', async () => {
    const { t } = await setup({ tests: [{ idea: IDEA, version: 3 }] });
    const fromRecord = await service(t).confirmationDetails(RUN, 'supports', 'It held.', '');
    const given = await service(t).confirmationDetails(RUN, 'supports', 'It held.', `${IDEA}@5`);

    expect(fromRecord).toBe(
      `An AI agent wants to record the run '${RUN}' as a 'supports' result testing ${IDEA}@3 in the knowledge base: It held.\n` +
        "acadus-kb will file a status proposal for a person to decide; the idea's status is not changed.",
    );
    expect(given).toContain(`${IDEA}@5`);
    expect(given).not.toContain(`${IDEA}@3`);
  });

  it('lists several declared versions and says when none is declared', async () => {
    const many = await setup({
      tests: [
        { idea: IDEA, version: 3 },
        { idea: 'idea-b-aaaaaa', version: 1 },
      ],
    });
    expect(await service(many.t).confirmationDetails(RUN, 'mixed', 'x', '')).toContain(
      `testing ${IDEA}@3, idea-b-aaaaaa@1 in`,
    );
    const none = await setup({ tests: [] });
    expect(await service(none.t).confirmationDetails(RUN, 'mixed', 'x', '  ')).toContain(
      'testing the idea version the export names (none is declared) in',
    );
  });

  it('refuses an unknown run before anything is asked', async () => {
    const { t } = await setup();
    await expect(service(t).confirmationDetails('nope-1', 'supports', 'S', '')).rejects.toThrow(
      "No run 'nope-1'",
    );
  });
});
