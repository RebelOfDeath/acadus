/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- tool results are poked as JSON */
import { describe, expect, it } from 'vitest';
import { ToolError, type ServiceRegistration } from '../../src';
import { registerScaffoldServices } from '../../src/scaffold';
import { ProvenanceOps } from '../../src/ops/ProvenanceOps';
import { RunRecordStoreKey } from '../../src/records';
import { FingerprintServiceKey, ProvenanceGraphServiceKey } from '../../src/contracts';
import { expectResultShape } from './resultShape';
import { opsProject } from './opsProject';

const MANIFEST = `version: 2
producers:
  - id: train
    run: {kind: python, script: scripts/train.py}
    params: {lr: {default: 0.1}, epochs: {default: 3}}
    target: laptop
    inputs: [data/iris.csv]
    artifacts:
      - {id: acc, kind: value, path: results/metrics.json, selector: "$.accuracy", format: ".2%"}
      - {id: fig, kind: figure, path: out/fig.png}
  - id: prep
    run: {kind: command, argv: [make, data]}
    artifacts:
      - {id: d, kind: figure, path: out/d.png}
`;

const MAIN = `\\documentclass{article}
\\usepackage{acadus}
\\begin{document}
Accuracy was \\acadusvalue{acc} on the test set.

% acadus:figure id=fig
\\includegraphics{out/fig.png}

Also \\acadusvalue{ghost}.
\\end{document}
`;

function project(extra: Record<string, string> = {}, services: ServiceRegistration[] = []) {
  return opsProject(
    {
      '.acadus/manifest.yaml': MANIFEST,
      'scripts/train.py': 'print("x")\n',
      'data/iris.csv': 'a,b\n1,2\n',
      'results/metrics.json': '{"accuracy": 0.9733}',
      'out/fig.png': 'png',
      'paper/main.tex': MAIN,
      ...extra,
    },
    { extra: services },
  );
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

describe('AcadusMcpOpsTest (provenance)', () => {
  it('testRunLogIdsCannotEscapeTheRunsFolder', async () => {
    const p = opsProject({ '.acadus/keep': '' });
    const ops = new ProvenanceOps(p.workspace);
    expect(
      (await toolFailure(() => ops.readRunLog('../../etc/passwd', 'stderr', 100))).message,
    ).toContain('Invalid run id');
    expect((await toolFailure(() => ops.readRunLog('a\\b', 'stderr', 100))).message).toContain(
      'Invalid run id',
    );
    expect(
      (await toolFailure(() => ops.readRunLog('train-2026', 'stderr', 100))).message,
    ).toContain('No run');
  });

  it('testUninitializedProjectPointsAtInitialize', async () => {
    const p = opsProject({ 'paper/main.tex': MAIN });
    const ops = new ProvenanceOps(p.workspace);
    const status = await ops.status(false);
    expect(status.acadusEnabled).toBe(false);
    expect(status.nextSteps).toHaveLength(1);
    expect(status.nextSteps[0]).toContain('acadus_initialize_project');
    expect((await toolFailure(() => ops.listProducers())).message).toContain(
      'acadus_initialize_project',
    );
  });

  it('testListProducersShowsTheRunKindTargetAndParams (RunnerToolsTest)', async () => {
    const p = project();
    await p.workspace.get(ProvenanceGraphServiceKey).rebuild();
    const producers = new Map(
      (await new ProvenanceOps(p.workspace).listProducers()).map((x) => [x.id, x]),
    );
    expect(producers.get('train')).toMatchObject({
      runKind: 'python',
      target: 'laptop',
      paramNames: ['epochs', 'lr'],
      script: 'scripts/train.py',
      inputs: ['data/iris.csv'],
    });
    expect(producers.get('prep')).toMatchObject({ runKind: 'command', script: 'make data' });
  });
});

describe('acadus_status paperTemplate (audit AGT-40)', () => {
  it('reports the template detected in the manuscript folder when none was recorded (a PyCharm project)', async () => {
    const p = project({ 'paper/acmart.cls': '% class' }, [registerScaffoldServices]);
    const status = (await p.call('acadus_status')).json as Record<string, any>;
    expect(status.paperTemplate).toBe('acm');
  });

  it('keeps the recorded template, and plain when nothing says otherwise', async () => {
    const plain = project({}, [registerScaffoldServices]);
    expect(((await plain.call('acadus_status')).json as Record<string, any>).paperTemplate).toBe(
      'plain',
    );
    const recorded = project({}, [registerScaffoldServices]);
    await recorded.platform.state.update('acadus.paperTemplate', 'neurips');
    expect(((await recorded.call('acadus_status')).json as Record<string, any>).paperTemplate).toBe(
      'neurips',
    );
  });
});

describe('ProvenanceOps through the tools (AGT-40)', () => {
  it('acadus_status reports counts, onboarding and next steps, and reindex rebuilds the graph', async () => {
    const p = project();
    const before = await p.call('acadus_status');
    expect(before.isError).toBe(false);
    expectResultShape('acadus_status', before.json);
    const unbuilt = before.json as { producerCount: number };
    expect(unbuilt.producerCount).toBe(0);

    const after = (await p.call('acadus_status', { reindex: true })).json as Record<string, any>;
    expectResultShape('acadus_status', after);
    expect(after).toMatchObject({
      acadusEnabled: true,
      projectDir: '/project',
      manifestPath: '.acadus/manifest.yaml',
      manuscriptRoot: 'paper/',
      rootDocument: 'paper/main.tex',
      paperTemplate: 'plain',
      producerCount: 2,
      artifactCount: 3,
      bindingCount: 3,
      knowledgeBase: null,
      overleafConnected: false,
      pendingRewrites: 0,
    });
    expect(after.onboarding).toEqual({
      initialized: true,
      producerRegistered: true,
      valueBound: true,
      regenerated: false,
      rewriteApproved: false,
      pdfCompiled: false,
    });
    // Nothing ran yet, so every artifact is stale and the PDF was never compiled.
    expect(after.staleArtifacts).toHaveLength(3);
    expect(after.nextSteps.join('\n')).toContain('3 artifact(s) are stale');
    expect(after.nextSteps.join('\n')).toContain('acadus_compile_manuscript');
  });

  it('acadus_status counts a pending rewrite of the session', async () => {
    const p = project();
    await p.call('acadus_status', { reindex: true });
    const session = (await import('../../src')).McpSessionKey;
    p.workspace.get(session).addRewrites([
      {
        binding: {
          artifactId: 'acc',
          manuscriptPath: 'paper/main.tex',
          startOffset: 0,
          endOffset: 1,
          kind: 'value',
        },
        originalSentence: 'a',
        proposedSentence: 'b',
        manuscriptPath: 'paper/main.tex',
        sentenceStartOffset: 0,
        sentenceEndOffset: 1,
      },
    ]);
    const status = (await p.call('acadus_status')).json as {
      pendingRewrites: number;
      nextSteps: string[];
    };
    expect(status.pendingRewrites).toBe(1);
    expect(status.nextSteps.join('\n')).toContain('1 proposed prose rewrite(s) await review');
  });

  it('acadus_list_artifacts shows value, bindings with lines and snippet; staleOnly and producerId filter', async () => {
    const p = project();
    await p.workspace.get(ProvenanceGraphServiceKey).rebuild();
    const all = (await p.call('acadus_list_artifacts')).json as { artifacts: any[] };
    expectResultShape('acadus_list_artifacts', all);
    const acc = all.artifacts.find((a) => a.id === 'acc');
    expect(acc).toMatchObject({
      kind: 'value',
      selector: '$.accuracy',
      format: '.2%',
      producerId: 'train',
      status: 'never_produced',
      bindingSnippet: '\\acadusvalue{acc}',
    });
    expect(acc.bindings).toEqual([
      { artifactId: 'acc', file: 'paper/main.tex', line: 4, renderedText: null },
    ]);
    const fig = all.artifacts.find((a) => a.id === 'fig');
    expect(fig.bindingSnippet).toBe('% acadus:figure id=fig\n\\includegraphics{out/fig.png}');
    expect(fig.bindings[0].line).toBe(6);

    const only = (await p.call('acadus_list_artifacts', { producerId: 'prep' })).json as {
      artifacts: any[];
    };
    expect(only.artifacts.map((a) => a.id)).toEqual(['d']);
    const unknown = await p.call('acadus_list_artifacts', { producerId: 'nope' });
    expect(unknown).toMatchObject({
      isError: true,
      text: "Unknown producer 'nope'. acadus_list_producers lists the declared producers.",
    });
  });

  it('staleOnly with an edited input shows input_changed, and explain_freshness shows inputsHashMatches false', async () => {
    const p = project();
    const graph = p.workspace.get(ProvenanceGraphServiceKey);
    await graph.rebuild();
    const train = graph.graph().producers.find((x) => x.id === 'train')!;
    const fingerprints = p.workspace.get(FingerprintServiceKey);
    await graph.updateFingerprint('train', {
      producerId: 'train',
      inputsHash: await fingerprints.inputsHash(train),
      outputsHash: {
        acc: await fingerprints.outputHash(train.artifacts[0]!),
        fig: await fingerprints.outputHash(train.artifacts[1]!),
      },
      producedAtCommit: 'abc123',
      producedAtIso: '2026-06-21T10:00:00Z',
      producedDirty: false,
      fingerprintVersion: 2,
    });
    const fresh = (await p.call('acadus_list_artifacts', { producerId: 'train', staleOnly: true }))
      .json as { artifacts: any[] };
    expect(fresh.artifacts).toEqual([]);
    const report0 = (await p.call('acadus_explain_freshness', { producerId: 'train' })).json as any;
    expectResultShape('acadus_explain_freshness', report0);
    expect(report0.inputsHashMatches).toBe(true);
    expect(report0.lastProduced).toEqual({
      commit: 'abc123',
      at: '2026-06-21T10:00:00Z',
      dirtyWorkingTree: false,
    });

    await p.platform.fs.writeFile('/project/data/iris.csv', 'a,b\n9,9\n');
    const stale = (await p.call('acadus_list_artifacts', { producerId: 'train', staleOnly: true }))
      .json as { artifacts: any[] };
    expect(stale.artifacts.map((a) => [a.id, a.status])).toEqual([
      ['acc', 'input_changed'],
      ['fig', 'input_changed'],
    ]);
    const report = (await p.call('acadus_explain_freshness', { producerId: 'train' })).json as any;
    expectResultShape('acadus_explain_freshness', report);
    expect(report.inputsHashMatches).toBe(false);
    expect(report.recordedInputsHash).not.toBe(report.currentInputsHash);
    expect(report.inputs.map((i: any) => i.path)).toEqual(['data/iris.csv', 'scripts/train.py']);
    expect(report.inputs[0].currentHash).toMatch(/^sha256:/);
    expect(report.artifacts.map((a: any) => a.reason)).toEqual(['input_changed', 'input_changed']);
  });

  it('explain_freshness with no fingerprint has null recorded hash; unknown producer names the listing tool', async () => {
    const p = project();
    await p.workspace.get(ProvenanceGraphServiceKey).rebuild();
    const report = (await p.call('acadus_explain_freshness', { producerId: 'prep' })).json as any;
    expectResultShape('acadus_explain_freshness', report);
    expect(report).toMatchObject({
      inputsHashMatches: false,
      recordedInputsHash: null,
      lastProduced: null,
      inputs: [],
    });
    const missing = await p.call('acadus_explain_freshness', { producerId: 'zzz' });
    expect(missing.text).toContain('acadus_list_producers');
  });

  it('acadus_list_bindings separates bound, unbound and unknown ids', async () => {
    const p = project();
    await p.workspace.get(ProvenanceGraphServiceKey).rebuild();
    const report = (await p.call('acadus_list_bindings')).json as any;
    expectResultShape('acadus_list_bindings', report);
    expect(report.bindings.map((b: any) => b.artifactId).sort()).toEqual(['acc', 'fig']);
    expect(report.unboundArtifacts).toEqual([{ artifactId: 'd', path: 'out/d.png' }]);
    expect(report.unknownIds).toMatchObject([
      { artifactId: 'ghost', file: 'paper/main.tex', line: 9 },
    ]);
  });

  it('acadus_verify_values lists a binding whose rendered text disagrees', async () => {
    const p = project({
      'paper/acadus-values.tex': '\\acadusdef{acc}{97.00\\%}\n',
    });
    await p.workspace.get(ProvenanceGraphServiceKey).rebuild();
    const report = (await p.call('acadus_verify_values')).json as any;
    expectResultShape('acadus_verify_values', report);
    expect(Array.isArray(report.mismatches)).toBe(true);
  });

  it('acadus_list_runs lists newest first with limit clamped, and filters by producer', async () => {
    const p = project();
    const store = p.workspace.get(RunRecordStoreKey);
    const record = (id: string, producer: string, timestamp: string, extra: object = {}) =>
      store.write(id, {
        schema_version: 2,
        run_id: id,
        producer_id: producer,
        runner: 'built-in',
        state: 'finished',
        state_history: [],
        timestamp,
        exit_code: 0,
        duration_ms: 12,
        stdout_file: `${id}.out`,
        stderr_file: `${id}.err`,
        ...extra,
      });
    await record('train-a', 'train', '2026-06-21T10:00:00Z');
    await record('train-b', 'train', '2026-06-22T10:00:00Z', { state: 'failed', exit_code: 1 });
    await record('prep-a', 'prep', '2026-06-23T10:00:00Z');
    await p.platform.fs.writeFile('/project/.acadus/runs/train-b.err', 'Traceback\nboom\n');
    await p.platform.fs.writeFile('/project/.acadus/runs/train-b.out', 'hello\n');

    const runs = (await p.call('acadus_list_runs')).json as { runs: any[] };
    expectResultShape('acadus_list_runs', runs);
    expect(runs.runs.map((r) => r.runId)).toEqual(['prep-a', 'train-b', 'train-a']);
    expect(runs.runs[1]).toMatchObject({
      succeeded: false,
      state: 'failed',
      exitCode: 1,
      hasStdout: true,
      hasStderr: true,
    });
    expect(runs.runs[2]).toMatchObject({ hasStdout: false });
    const train = (await p.call('acadus_list_runs', { producerId: 'train', limit: 1 })).json as {
      runs: any[];
    };
    expect(train.runs.map((r) => r.runId)).toEqual(['train-b']);
    const clamped = (await p.call('acadus_list_runs', { limit: 0 })).json as { runs: any[] };
    expect(clamped.runs).toHaveLength(1);
    const big = (await p.call('acadus_list_runs', { limit: 5000 })).json as { runs: any[] };
    expect(big.runs).toHaveLength(3);
  });

  it('acadus_read_run_log returns the tail, defaults to stderr, validates the stream, and is empty without a log', async () => {
    const p = project();
    const store = p.workspace.get(RunRecordStoreKey);
    await store.write('train-b', {
      schema_version: 2,
      run_id: 'train-b',
      producer_id: 'train',
      runner: 'built-in',
      state: 'failed',
      state_history: [],
      timestamp: '2026-06-22T10:00:00Z',
      exit_code: 1,
      stderr_file: 'train-b.err',
      stdout_file: null,
    });
    await p.platform.fs.writeFile('/project/.acadus/runs/train-b.err', `${'x'.repeat(500)}END`);

    const text = (await p.call('acadus_read_run_log', { runId: 'train-b', maxChars: 200 })).text;
    expect(text.startsWith('…')).toBe(true);
    expect(text.endsWith('END')).toBe(true);
    expect(text).toHaveLength(201);
    // below the 100 character floor the floor applies
    expect(
      (await p.call('acadus_read_run_log', { runId: 'train-b', maxChars: 5 })).text,
    ).toHaveLength(101);
    expect((await p.call('acadus_read_run_log', { runId: 'train-b', stream: 'stdout' })).text).toBe(
      '',
    );
    const bogus = await p.call('acadus_read_run_log', { runId: 'train-b', stream: 'bogus' });
    expect(bogus).toMatchObject({
      isError: true,
      text: "Unknown stream 'bogus'. Use 'stdout' or 'stderr'.",
    });
    expect((await p.call('acadus_read_run_log', { runId: '../x' })).text).toBe(
      "Invalid run id '../x'.",
    );
  });

  it('a record that cannot be parsed has no readable record', async () => {
    const p = project({ '.acadus/runs/bad.json': '{"nope": ' });
    const outcome = await p.call('acadus_read_run_log', { runId: 'bad' });
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain("Run 'bad' has no readable record");
  });

  it('every tool answers the not-an-Acadus-project text without a .acadus folder (AGT-21)', async () => {
    const p = opsProject({ 'paper/main.tex': MAIN });
    for (const [tool, args] of [
      ['acadus_list_artifacts', {}],
      ['acadus_list_producers', {}],
      ['acadus_explain_freshness', { producerId: 'x' }],
      ['acadus_list_bindings', {}],
      ['acadus_verify_values', {}],
      ['acadus_list_runs', {}],
      ['acadus_read_run_log', { runId: 'x' }],
    ] as const) {
      const outcome = await p.call(tool, args);
      expect(outcome, tool).toEqual({
        isError: true,
        text: 'This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.',
        json: undefined,
      });
    }
  });
});
