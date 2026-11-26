/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- exports are inspected as plain JSON */
import { describe, expect, it } from 'vitest';
import type { ArtifactDecl, ProducerTest } from '../../src/model/provenance';
import type { RunRecord } from '../../src/model/runRecord';
import {
  buildRunExport,
  EXPORT_NAME,
  encodeRunExport,
  encodeRunExportWithinLimit,
  exportProjectName,
  MAX_EXPORT_BYTES,
  parseRunRecord,
  registerRecordServices,
  RunExportError,
  RunExportServiceKey,
  type ExportVersion,
} from '../../src/records';
import { runExportSchema } from '../../src/schemas';
import { createTestWorkspace } from '../../src/testing';

const commit = '3f1c9a7b52e04d8a6c1f90b3e7d2a4c58b6e0f19';
const ideaId = 'idea-trust-calibration-probe-k3x5q2';
const kbId = 'kb-01jb3k9x4q8m2r7t5v6w0y1z2a';
const runId = 'calibration-2026-10-19T09-14-22-481';

function record(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    schema_version: 2,
    producer_id: 'calibration',
    script: 'scripts/calibration.py',
    inputs: ['data/sessions.csv'],
    artifacts: [
      {
        id: 'calibration_error',
        kind: 'value',
        path: 'out/calibration.json',
        selector: '$.error',
        format: '.3f',
      },
      { id: 'calibration_plot', kind: 'figure', path: 'out/calibration.png' },
    ],
    exit_code: 0,
    env_signature: {
      python_version: '3.12.4',
      interpreter_path: '/home/ana/.venv/bin/python',
      deps_hash: 'c0ffee11d00d',
    },
    timestamp: '2026-10-19T09:14:22.481Z',
    duration_ms: 8120,
    run_id: runId,
    inputs_hash: 'sha256:9f2b',
    outputs_hash: { calibration_error: 'sha256:41d0', calibration_plot: 'sha256:77aa' },
    produced_at_commit: commit,
    produced_at: '2026-10-19T09:14:30.002Z',
    produced_dirty: false,
    in_git: true,
    tests: [],
    timed_out: false,
    cancelled: false,
    runner: 'built-in',
    state: 'finished',
    state_history: [],
    fingerprint_version: 2,
    ...overrides,
  };
}

function build(
  r: RunRecord,
  tests: ProducerTest[] = [],
  project = 'trust-study',
  version: ExportVersion = 'acadus-run/1',
) {
  return buildRunExport(project, r, 'file-id', tests, version);
}

function code(block: () => unknown): string {
  try {
    block();
  } catch (error) {
    expect(error).toBeInstanceOf(RunExportError);
    return (error as RunExportError).code;
  }
  throw new Error('expected a refusal');
}

function refusedWith(contains: string, block: () => unknown): void {
  try {
    block();
  } catch (error) {
    expect(error).toBeInstanceOf(RunExportError);
    expect((error as Error).message).toContain(contains);
    return;
  }
  throw new Error(`expected a RunExportError containing '${contains}'`);
}

const figure = (id: string, p: string): ArtifactDecl => ({ id, kind: 'figure', path: p });

describe('export content', () => {
  it('testExportCarriesTheRunRecordsOwnNamesAndTheCamelCaseFingerprint', () => {
    const tests: ProducerTest[] = [{ kb: kbId, idea: ideaId, version: 2 }];
    const text = encodeRunExport(build(record(), tests));
    expect(runExportSchema.safeParse(JSON.parse(text)).success).toBe(true);
    const json = JSON.parse(text) as Record<string, any>;
    expect(json.format).toBe('acadus-run/1');
    expect(json.project).toBe('trust-study');
    expect(json.producer.id).toBe('calibration');
    expect(json.producer.script).toBe('scripts/calibration.py');
    expect(JSON.stringify(json.producer.artifacts)).toContain('"selector":"$.error"');
    expect(json.run.run_id).toBe(runId);
    expect(json.run.exit_code).toBe(0);
    expect(json.run.duration_ms).toBe(8120);
    expect(json.run.env_signature.deps_hash).toBe('c0ffee11d00d');
    expect(text).not.toContain('/home/ana');
    expect(json.run.in_git).toBe(true);
    expect(json.fingerprint.inputsHash).toBe('sha256:9f2b');
    expect(json.fingerprint.producedAtCommit).toBe(commit);
    expect(json.fingerprint.producedAtIso).toBe('2026-10-19T09:14:30.002Z');
    expect(Object.keys(json.fingerprint.outputsHash)).toEqual([
      'calibration_error',
      'calibration_plot',
    ]);
    expect(JSON.stringify(json.tests)).toBe(`[{"kb":"${kbId}","idea":"${ideaId}","version":2}]`);
  });

  it('testEveryFieldIsWrittenEvenAtItsDefault', () => {
    const json = JSON.parse(encodeRunExport(build(record()))) as Record<string, any>;
    expect(Object.keys(json)).toEqual([
      'format',
      'project',
      'producer',
      'run',
      'fingerprint',
      'tests',
    ]);
    expect(Object.keys(json.run)).toEqual([
      'run_id',
      'exit_code',
      'timestamp',
      'duration_ms',
      'env_signature',
      'timed_out',
      'cancelled',
      'in_git',
    ]);
    expect(Object.keys(json.run.env_signature)).toEqual(['python_version', 'deps_hash']);
    expect(Object.keys(json.fingerprint)).toEqual([
      'producerId',
      'inputsHash',
      'outputsHash',
      'producedAtCommit',
      'producedAtIso',
      'producedDirty',
    ]);
    expect(json.tests).toEqual([]);
  });

  it('testSchemaCheckCatchesAWrongFile', () => {
    const text = encodeRunExport(build(record()));
    const broken = JSON.parse(
      text.replace(commit, commit.slice(0, 7)).replace('acadus-run/1', 'acadus-run/3'),
    ) as unknown;
    const result = runExportSchema.safeParse(broken);
    expect(result.success).toBe(false);
  });

  it('testProjectOutsideGitHasANullCommitAndInGitFalse', () => {
    const text = encodeRunExport(build(record({ in_git: false, produced_at_commit: undefined })));
    expect(runExportSchema.safeParse(JSON.parse(text)).success).toBe(true);
    const json = JSON.parse(text) as Record<string, any>;
    expect(json.run.in_git).toBe(false);
    expect(json.fingerprint.producedAtCommit).toBeNull();
    expect(text).toContain('"producedAtCommit": null');
  });

  it('testDirtyTreeKeepsItsCommitAndAFlagAndNoCommitIsAllowedWhenDirty', () => {
    const dirty = build(record({ produced_dirty: true }));
    expect(dirty.fingerprint.producedAtCommit).toBe(commit);
    expect(dirty.fingerprint.producedDirty).toBe(true);
    const unborn = build(record({ produced_at_commit: undefined, produced_dirty: true }));
    expect(unborn.fingerprint.producedAtCommit).toBeNull();
    expect(runExportSchema.safeParse(JSON.parse(encodeRunExport(unborn))).success).toBe(true);
  });

  it('testCleanTreeWithoutACommitIsRefused', () => {
    refusedWith('no commit', () =>
      build(record({ produced_at_commit: undefined, produced_dirty: false })),
    );
  });

  it('testAbbreviatedCommitIsRefusedAndAnUpperCaseOneIsLowered', () => {
    refusedWith('full object id', () => build(record({ produced_at_commit: commit.slice(0, 7) })));
    expect(
      build(record({ produced_at_commit: commit.toUpperCase() })).fingerprint.producedAtCommit,
    ).toBe(commit);
  });

  it('testRecordWithoutAFingerprintIsRefused', () => {
    refusedWith('no fingerprint', () => build(record({ inputs_hash: undefined })));
  });

  it('testOutputHashesOfUndeclaredArtifactsAreLeftOut', () => {
    const withExtra = record({ outputs_hash: { ...record().outputs_hash, ghost: 'sha256:00' } });
    expect(Object.keys(build(withExtra).fingerprint.outputsHash)).toEqual([
      'calibration_error',
      'calibration_plot',
    ]);
  });

  it('testOlderRecordUsesItsFileNameAsTheRunId', () => {
    const noId = record();
    delete (noId as Partial<RunRecord>).run_id;
    expect(build(noId).run.run_id).toBe('file-id');
  });

  it('testNoOptionalValueIsWrittenAsNullAndOnlyTheCommitMayBe', () => {
    const sparse: RunRecord = {
      schema_version: 2,
      producer_id: 'calibration',
      script: 'scripts/calibration.py',
      artifacts: [{ id: 'calibration_plot', kind: 'figure', path: 'out/calibration.png' }],
      run_id: runId,
      inputs_hash: 'sha256:9f2b',
      in_git: false,
      runner: 'built-in',
      state: 'finished',
      state_history: [],
      timestamp: null,
    };
    const text = encodeRunExport(build(sparse, [{ idea: ideaId, version: 1 }]));
    expect(runExportSchema.safeParse(JSON.parse(text)).success).toBe(true);
    const nulls: string[] = [];
    const walk = (value: unknown, at: string): void => {
      if (value === null) nulls.push(at);
      else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${at}/${i}`));
      else if (typeof value === 'object')
        for (const [k, v] of Object.entries(value)) walk(v, `${at}/${k}`);
    };
    walk(JSON.parse(text), '');
    expect(nulls).toEqual(['/fingerprint/producedAtCommit']);
    const json = JSON.parse(text) as Record<string, any>;
    expect('kb' in json.tests[0]).toBe(false);
    expect('timestamp' in json.run).toBe(false);
    expect('env_signature' in json.run).toBe(false);
  });

  it('testRecordWithoutAScriptIsRefused', () => {
    refusedWith('no script recorded', () => build(record({ script: undefined })));
    refusedWith('no script recorded', () => build(record({ script: '  ' })));
  });

  it('testNestedRepositoryIsNamedInTheRunOnlyWhenItIsInsideTheProject', () => {
    const nested = build(record({ repo_root: 'tools/inner' }));
    expect(nested.run.repo).toBe('tools/inner');
    expect(runExportSchema.safeParse(JSON.parse(encodeRunExport(nested))).success).toBe(true);
    expect(build(record()).run.repo).toBeUndefined();
    expect(build(record({ repo_root: '../elsewhere' })).run.repo).toBeUndefined();
    expect(build(record({ repo_root: '/abs' })).run.repo).toBeUndefined();
    expect(build(record({ repo_root: 'C:\\repo' })).run.repo).toBeUndefined();
    expect(build(record({ repo_root: 'a\\b' })).run.repo).toBe('a/b');
  });
});

describe('names, paths, limits', () => {
  it('testProjectNameIsSanitized', () => {
    expect(exportProjectName('trust-study')).toBe('trust-study');
    expect(exportProjectName('My Paper 2')).toBe('My-Paper-2');
    expect(exportProjectName('a/b')).toBe('a-b');
    expect(exportProjectName('--.paper')).toBe('paper');
    expect(exportProjectName('   ')).toBe('project');
    expect(exportProjectName('x'.repeat(300))).toHaveLength(128);
    expect(EXPORT_NAME.test(exportProjectName('Überraschung (v2)'))).toBe(true);
    // An astral character is two UTF-16 units, so it becomes two dashes, as in Kotlin.
    expect(exportProjectName('a😀b')).toBe('a--b');
  });

  it('testAbsolutePathsAndPathsThatEscapeAreRefused', () => {
    refusedWith('absolute', () => build(record({ script: '/home/ana/scripts/x.py' })));
    refusedWith('absolute', () => build(record({ script: 'C:\\work\\x.py' })));
    refusedWith('absolute', () => build(record({ inputs: ['/data/x.csv'] })));
    refusedWith("'..'", () => build(record({ inputs: ['../data/x.csv'] })));
    refusedWith("'..'", () => build(record({ inputs: ['data/../../x.csv'] })));
    refusedWith('absolute', () => build(record({ artifacts: [figure('a', '/tmp/a.png')] })));
    refusedWith("'..'", () => build(record({ artifacts: [figure('a', 'out/../../a.png')] })));
  });

  it('testBackslashesBecomeForwardSlashes', () => {
    expect(build(record({ inputs: ['data\\sessions.csv'] })).producer.inputs).toEqual([
      'data/sessions.csv',
    ]);
  });

  it('testIdsOutsideTheNameRuleAreRefused', () => {
    refusedWith('producer id', () => build(record({ producer_id: 'bad/id' })));
    refusedWith('run id', () => build(record({ run_id: '../escape' })));
    refusedWith('artifact id', () => build(record({ artifacts: [figure('has space', 'a.png')] })));
  });

  it('testCountLimitsAreEnforced', () => {
    const many = Array.from({ length: 201 }, (_, i) => figure(`a${i + 1}`, `out/a${i + 1}.png`));
    refusedWith('201 artifacts', () => build(record({ artifacts: many })));
    refusedWith('1001 inputs', () =>
      build(record({ inputs: Array.from({ length: 1001 }, (_, i) => `data/${i + 1}.csv`) })),
    );
  });

  it('testOldRunRecordStillParsesButCannotBeExported', () => {
    const old = JSON.stringify({
      producer_id: 'train',
      script: 'scripts/train.py',
      inputs: ['data/raw.csv'],
      artifacts: [
        { id: 'acc', kind: 'value', path: 'results/metrics.json', selector: '$.accuracy' },
      ],
      exit_code: 0,
      timestamp: '2026-06-21T10:00:00',
      duration_ms: 1200,
      stdout_file: 'train.out',
    });
    const parsed = parseRunRecord(old, 'train-2026-06-21T10-00-00');
    expect(parsed.producer_id).toBe('train');
    expect(parsed.inputs_hash).toBeUndefined();
    expect(parsed.outputs_hash).toEqual({});
    expect(parsed.produced_at_commit).toBeUndefined();
    expect(parsed.produced_dirty).toBe(false);
    expect(parsed.in_git).toBe(true);
    refusedWith('Run the producer again', () =>
      buildRunExport('p', parsed, 'train-2026', [], 'acadus-run/2'),
    );
  });
});

describe('refusal codes and the format versions', () => {
  const v2 = (r: RunRecord, tests: readonly ProducerTest[] = r.tests ?? []) =>
    buildRunExport('trust-study', r, 'file-id', tests, 'acadus-run/2');

  it('testEveryRefusalHasItsStableCode', () => {
    expect(code(() => build(record({ producer_id: 'bad/id' })))).toBe('invalid-name');
    expect(code(() => build(record({ run_id: '../escape' })))).toBe('invalid-name');
    expect(code(() => build(record({ artifacts: [figure('has space', 'a.png')] })))).toBe(
      'invalid-name',
    );
    expect(code(() => build(record({ inputs_hash: undefined })))).toBe('no-fingerprint');
    expect(code(() => build(record({ inputs_hash: '  ' })))).toBe('no-fingerprint');
    expect(code(() => build(record({ inputs_hash: `sha256:${'a'.repeat(300)}` })))).toBe(
      'inputs-hash-too-long',
    );
    expect(code(() => build(record({ inputs: [''] })))).toBe('path-invalid');
    expect(code(() => build(record({ script: 'x'.repeat(501) })))).toBe('path-invalid');
    expect(code(() => build(record({ script: '/home/ana/scripts/x.py' })))).toBe('path-absolute');
    expect(code(() => build(record({ script: 'C:\\work\\x.py' })))).toBe('path-absolute');
    expect(code(() => build(record({ inputs: ['data/../../x.csv'] })))).toBe('path-escapes');
    expect(
      code(() =>
        build(
          record({
            artifacts: Array.from({ length: 201 }, (_, i) =>
              figure(`a${i + 1}`, `out/a${i + 1}.png`),
            ),
          }),
        ),
      ),
    ).toBe('too-many-artifacts');
    expect(
      code(() =>
        build(record({ inputs: Array.from({ length: 1001 }, (_, i) => `data/${i + 1}.csv`) })),
      ),
    ).toBe('too-many-inputs');
    expect(code(() => build(record({ script: undefined })))).toBe('no-script');
    expect(code(() => build(record({ produced_at_commit: undefined })))).toBe(
      'no-commit-clean-tree',
    );
    expect(code(() => build(record({ produced_at_commit: '0123456' })))).toBe('bad-commit');
    expect(
      code(() =>
        build(
          record(),
          Array.from({ length: 101 }, (_, i) => ({ idea: ideaId, version: i + 1 })),
        ),
      ),
    ).toBe('too-many-tests');
  });

  it('testARunThatHasNotFinishedIsRefusedWithNotFinished', () => {
    for (const state of ['queued', 'running', 'lost'] as const) {
      expect(code(() => v2(record({ state })))).toBe('not-finished');
      expect(code(() => build(record({ state })))).toBe('not-finished');
    }
    for (const state of ['finished', 'failed', 'cancelled'] as const)
      expect(v2(record({ state })).run.state).toBe(state);
  });

  it('puts the state in the refusal message', () => {
    refusedWith(
      "Run 'calibration-2026-10-19T09-14-22-481' is running; only a finished, failed, or cancelled run can be exported.",
      () => v2(record({ state: 'running' })),
    );
  });

  it('testTheChecksRunInTheSpecsOrder', () => {
    const bare = { inputs_hash: undefined, script: undefined };
    expect(code(() => v2(record({ ...bare, producer_id: 'bad/id', state: 'running' })))).toBe(
      'invalid-name',
    );
    expect(code(() => v2(record({ ...bare, state: 'running' })))).toBe('not-finished');
    expect(code(() => v2(record(bare)))).toBe('no-fingerprint');
    expect(code(() => v2(record({ script: undefined, produced_at_commit: undefined })))).toBe(
      'no-script',
    );
  });

  it('testExportVersionIsSelectableAndVersion1KeepsItsKeys', () => {
    const rec = record({
      produced_dirty: true,
      runner: 'acadus-exp',
      state: 'failed',
      experiment_id: 'exp-1',
      seed: 7,
      params: { lr: 0.1 },
      environment_identity: {
        kind: 'docker',
        identity: `image=sha256:${'d'.repeat(64)}`,
        details: { tag: 'x:1' },
      },
      patch_hash: `sha256:${'e'.repeat(64)}`,
      target: {
        name: 'c',
        host: { kind: 'ssh', alias: 'secret' },
        scheduler: { kind: 'slurm', partition: 'gpu' },
        environment: { kind: 'docker', image: 'x:1' },
      },
    });
    const one = JSON.parse(encodeRunExport(build(rec))) as Record<string, any>;
    const two = JSON.parse(encodeRunExport(v2(rec))) as Record<string, any>;
    expect(one.format).toBe('acadus-run/1');
    expect(two.format).toBe('acadus-run/2');
    const runKeys1 = Object.keys(one.run);
    expect(runKeys1).toEqual([
      'run_id',
      'exit_code',
      'timestamp',
      'duration_ms',
      'env_signature',
      'timed_out',
      'cancelled',
      'in_git',
    ]);
    expect(Object.keys(one.fingerprint)).toEqual([
      'producerId',
      'inputsHash',
      'outputsHash',
      'producedAtCommit',
      'producedAtIso',
      'producedDirty',
    ]);
    for (const k of runKeys1) expect(two.run[k], k).toEqual(one.run[k]);
    expect(two.run.runner).toBe('acadus-exp');
    expect(two.run.state).toBe('failed');
    expect(two.run.experiment_id).toBe('exp-1');
    expect(two.run.seed).toBe(7);
    expect(JSON.stringify(two.run.params)).toBe('{"lr":0.1}');
    expect(JSON.stringify(two.run.environment_identity)).toBe(
      `{"kind":"docker","identity":"image=sha256:${'d'.repeat(64)}"}`,
    );
    expect(JSON.stringify(two.run.target)).toBe(
      '{"name":"c","host":{"kind":"ssh"},"scheduler":{"kind":"slurm"},"environment":{"kind":"docker"}}',
    );
    expect(two.fingerprint.fingerprintVersion).toBe(2);
    expect(two.fingerprint.patchHash).toBe(`sha256:${'e'.repeat(64)}`);
    expect(runExportSchema.safeParse(two).success).toBe(true);
  });

  it('testVersion2OfAPlainBuiltInRunLeavesOutWhatItDoesNotHave', () => {
    // The identity comes from the record's signature when it has no identity of its own.
    const parsed = parseRunRecord(
      JSON.stringify({
        ...record(),
        env_signature: { python_version: '3.12.4', deps_hash: 'c0ffee11d00d' },
      }),
      runId,
    );
    const text = encodeRunExport(v2(parsed));
    const run = (JSON.parse(text) as Record<string, any>).run;
    expect(run.runner).toBe('built-in');
    expect(run.state).toBe('finished');
    for (const k of ['experiment_id', 'seed', 'params', 'target']) expect(k in run, k).toBe(false);
    expect(JSON.stringify(run.environment_identity)).toBe(
      '{"kind":"bare","identity":"lock=c0ffee11d00d;python=3.12.4"}',
    );
    expect('patchHash' in (JSON.parse(text) as Record<string, any>).fingerprint).toBe(false);
    expect(text).not.toContain('/home');
  });

  it('keeps the target out of the export when it names nothing worth saying', () => {
    expect(v2(record({ target: { host: { alias: 'x' } } })).run.target).toBeUndefined();
    expect(v2(record({ target: {} })).run.target).toBeUndefined();
    expect(v2(record({ params: {} })).run.params).toBeUndefined();
  });

  it('testExportOverTheSizeLimitIsRefusedWithTooLarge', () => {
    const big = record({ params: { pad: 'x'.repeat(1_100_000) } });
    expect(code(() => encodeRunExportWithinLimit(v2(big)))).toBe('too-large');
    refusedWith('limit of the format', () => encodeRunExportWithinLimit(v2(big)));
    expect(MAX_EXPORT_BYTES).toBe(1_000_000);
  });
});

describe('RunExportService', () => {
  const ROOT = '/project';

  function project(
    options: { manifest?: string; rec?: RunRecord; rawRecord?: string; name?: string } = {},
  ) {
    const rec = options.rec ?? record();
    const root = options.name ? `/${options.name}` : ROOT;
    const files: Record<string, string> = {
      [`${root}/.acadus/runs/${rec.run_id ?? runId}.json`]:
        options.rawRecord ?? JSON.stringify(rec),
    };
    if (options.manifest !== undefined) files[`${root}/.acadus/manifest.yaml`] = options.manifest;
    const { workspace, platform } = createTestWorkspace({
      root,
      files,
      registrations: [registerRecordServices],
    });
    return { service: workspace.get(RunExportServiceKey), platform, workspace };
  }

  it('testServiceWritesTheFileUnderExportsAndTakesTestsFromTheRecordNotTheManifest', async () => {
    const { service, platform } = project({
      manifest:
        `version: 1\nproducers:\n  - id: calibration\n    script: scripts/calibration.py\n    tests: [{idea: ${ideaId}, version: 9}]\n` +
        '    artifacts: [{id: calibration_plot, kind: figure, path: out/calibration.png}]\n',
      rec: record({ tests: [{ kb: kbId, idea: ideaId, version: 2 }] }),
    });
    const exported = await service.export(runId, 'acadus-run/1');
    expect(exported.file).toBe(`${ROOT}/.acadus/exports/${runId}.json`);
    expect(exported.relativePath).toBe(`.acadus/exports/${runId}.json`);
    const text = await platform.fs.readText(exported.file);
    expect(Buffer.byteLength(text)).toBe(exported.bytes);
    expect(runExportSchema.safeParse(JSON.parse(text)).success).toBe(true);
    expect(exported.export.tests).toEqual([{ kb: kbId, idea: ideaId, version: 2 }]);
    expect(exported.export.producer.artifacts).toHaveLength(2);
  });

  it('testProjectNameIsTheManifestsOrTheFolderNotTheIdeProjectName', async () => {
    expect((await project({ name: 'my demo' }).service.export(runId)).export.project).toBe(
      'my-demo',
    );
    const named = project({ manifest: 'version: 1\nproject: Trust Study 2026\nproducers: []\n' });
    expect((await named.service.export(runId)).export.project).toBe('Trust-Study-2026');
    // A project that is not a string, a blank one and a manifest that does not parse fall back to the folder.
    for (const manifest of [
      'project: 42\n',
      'project: "  "\n',
      'project: [\n',
      '- just\n- a list\n',
    ]) {
      expect((await project({ manifest }).service.export(runId)).export.project, manifest).toBe(
        'project',
      );
    }
  });

  it('testExportOfARecordWithoutTestsHasEmptyTests', async () => {
    const { service } = project({
      manifest: `version: 1\nproducers:\n  - id: calibration\n    script: scripts/calibration.py\n    tests: [{idea: ${ideaId}, version: 2}]\n    artifacts: [{id: a, kind: figure, path: a.png}]\n`,
    });
    expect((await service.export(runId)).export.tests).toEqual([]);
  });

  it('testExportingAgainGivesTheSameFile', async () => {
    const { service, platform } = project();
    const first = await platform.fs.readText((await service.export(runId)).file);
    expect(await platform.fs.readText((await service.export(runId)).file)).toBe(first);
  });

  it('testUnknownRunAndBadRunIdAreRefused', async () => {
    const { service } = project();
    await expect(service.export('nothing-2026')).rejects.toMatchObject({ code: 'no-such-run' });
    await expect(service.export('nothing-2026')).rejects.toThrow('No run');
    await expect(service.export('../../etc/passwd')).rejects.toMatchObject({
      code: 'invalid-name',
    });
    await expect(service.export('../../etc/passwd')).rejects.toThrow('not a run id');
  });

  it('testRecordWithoutARunIdIsFoundByFileName', async () => {
    const noId = record();
    delete (noId as Partial<RunRecord>).run_id;
    const { service } = project({
      rec: { ...noId, run_id: undefined } as unknown as RunRecord,
      rawRecord: JSON.stringify(noId),
    });
    // The file is named by the helper above under the default id, so it is found by that name.
    expect((await service.export(runId)).export.run.run_id).toBe(runId);
  });

  it('finds a record by its run_id when the file has another name', async () => {
    const { service, platform } = project();
    await platform.fs.rename(
      `${ROOT}/.acadus/runs/${runId}.json`,
      `${ROOT}/.acadus/runs/renamed.json`,
    );
    expect((await service.export(runId)).export.run.run_id).toBe(runId);
  });

  it('skips records it cannot read and empty claimed files while looking', async () => {
    const { service, platform } = project();
    await platform.fs.writeFile(`${ROOT}/.acadus/runs/a-broken.json`, '{not json');
    await platform.fs.writeFile(`${ROOT}/.acadus/runs/a-claimed.json`, '');
    expect((await service.export(runId)).export.run.run_id).toBe(runId);
  });

  it('testExportOverTheSizeLimitIsRefusedAndNothingIsWritten', async () => {
    const huge = record({
      artifacts: [
        {
          id: 'a',
          kind: 'value',
          path: 'out/a.json',
          selector: 's'.repeat(MAX_EXPORT_BYTES),
          format: null,
        },
      ],
    });
    const { service, platform } = project({ rec: huge });
    await expect(service.export(runId)).rejects.toMatchObject({ code: 'too-large' });
    expect(await platform.fs.stat(`${ROOT}/.acadus/exports/${runId}.json`)).toBeUndefined();
  });
});
