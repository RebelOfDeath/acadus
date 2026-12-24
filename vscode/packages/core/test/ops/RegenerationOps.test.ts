/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- tool results are poked as JSON */
import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, operation, ToolError } from '../../src';
import type { ProposedRewrite } from '../../src/model/propagation';
import { RegenerationOps } from '../../src/ops/RegenerationOps';
import { figureArtifact, producer, valueArtifact } from '../propagation/fakes';
import { expectResultShape } from './resultShape';
import { opsFixture } from './opsFixture';

const ACC = valueArtifact('acc', 'results/metrics.json', '$.accuracy', '.2%');
const PARAGRAPH =
  'Our model reached an accuracy of \\acadusvalue{acc}, demonstrating strong generalization across all three classes.';
const MAIN = `\\documentclass{article}\n\\usepackage{acadus}\n\\begin{document}\n\n${PARAGRAPH}\n\n\\end{document}`;

function fixture(main = MAIN) {
  const train = producer(
    'train',
    'scripts/train.py',
    [ACC, figureArtifact('fig', 'out/fig.png')],
    ['data/raw.csv'],
  );
  const prep = producer('prep', 'scripts/prep.py', [figureArtifact('d', 'out/d.png')]);
  const f = opsFixture(
    {
      '.acadus/manifest.yaml': 'version: 1\n',
      'results/metrics.json': '{"accuracy": 0.95}',
      'out/fig.png': 'png',
      'paper/main.tex': main,
    },
    [train, prep],
  );
  f.platform.settings.setRaw('acadus.ai.rewriteOnRegenerate', true, 'user');
  let run = 0;
  f.execution.handler = async (p) => {
    if (p.id === 'train') {
      run++;
      await f.write(
        'results/metrics.json',
        run === 1 ? '{"accuracy": 0.95}' : '{"accuracy": 0.10}',
      );
    }
    return { exitCode: 0, stdout: 'ok', stderr: '', durationMs: 7 };
  };
  f.rewrite.handler = (r) =>
    r.sentence.replace('strong generalization', 'poor generalization due to overfitting');
  return f;
}

type Fixture = ReturnType<typeof fixture>;

/** A rewrite for the first occurrence of `original` in `paper/main.tex`, as a regeneration would park it. */
function rewriteOf(original: string, proposed: string, text: string): ProposedRewrite {
  const start = text.indexOf(original);
  return {
    binding: {
      artifactId: 'acc',
      manuscriptPath: 'paper/main.tex',
      startOffset: start,
      endOffset: start + original.length,
      kind: 'value',
      renderedText: '0.91',
    },
    originalSentence: original,
    proposedSentence: proposed,
    manuscriptPath: 'paper/main.tex',
    sentenceStartOffset: start,
    sentenceEndOffset: start + original.length,
  };
}

async function toolFailure(run: () => unknown): Promise<ToolError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError);
    return error as ToolError;
  }
  throw new Error('expected a tool error');
}

/** Two runs, the second changing the value, so the second reports a proposed rewrite. */
async function regenerateTwice(f: Fixture) {
  await f.graph.rebuild();
  f.platform.prompts.willConfirm(true).willConfirm(true);
  await f.call('acadus_regenerate', { producerId: 'train' });
  return await f.call('acadus_regenerate', { producerId: 'train' });
}

describe('AcadusMcpOpsTest (rewrites)', () => {
  const text = 'Intro.\n\nAccuracy rose to 0.91 here.\n';

  it('testNoOpRewritesAreNotParked', () => {
    const f = fixture(text);
    const same = rewriteOf('Accuracy', 'Accuracy', text);
    expect(f.session.addRewrites([same]).size).toBe(0);
    expect(f.session.pendingRewrites().size).toBe(0);
  });

  it('testApplyRewriteWritesProposalAndClearsIt', async () => {
    const f = fixture(text);
    const original = 'Accuracy rose to 0.91 here.';
    const id = [
      ...f.session.addRewrites([rewriteOf(original, 'Accuracy rose to 0.95 here.', text)]).keys(),
    ][0]!;
    const decision = await new RegenerationOps(f.workspace, f.session).applyRewrite(id, null);
    expect(decision).toEqual({ rewriteId: id, applied: true, reason: null });
    expect(await f.read('paper/main.tex')).toBe('Intro.\n\nAccuracy rose to 0.95 here.\n');
    expect((await new RegenerationOps(f.workspace, f.session).pendingRewrites()).rewrites).toEqual(
      [],
    );
    expect(f.platform.state.get('acadus.onboarding.approved')).toBe(true);
  });

  it('testApplyRewriteAcceptsAnEditedReplacement', async () => {
    const f = fixture('Accuracy rose to 0.91.\n');
    const id = [
      ...f.session
        .addRewrites([
          rewriteOf('Accuracy rose to 0.91.', 'Accuracy rose to 0.95.', 'Accuracy rose to 0.91.\n'),
        ])
        .keys(),
    ][0]!;
    await new RegenerationOps(f.workspace, f.session).applyRewrite(
      id,
      'Accuracy improved to 0.95.',
    );
    expect(await f.read('paper/main.tex')).toBe('Accuracy improved to 0.95.\n');
  });

  it('testApplyRewriteIsSkippedWhenThePassageChanged', async () => {
    const f = fixture('Accuracy rose to 0.91.\n');
    const id = [
      ...f.session
        .addRewrites([
          rewriteOf('Accuracy rose to 0.91.', 'Accuracy rose to 0.95.', 'Accuracy rose to 0.91.\n'),
        ])
        .keys(),
    ][0]!;
    await f.platform.documents.replaceText(f.abs('paper/main.tex'), 'Accuracy fell to 0.80.\n');
    const decision = await new RegenerationOps(f.workspace, f.session).applyRewrite(id, null);
    expect(decision.applied).toBe(false);
    expect(decision.reason).toContain('changed');
    expect(decision.reason).toContain('; regenerate to get a fresh proposal');
    expect(await f.platform.documents.readText(f.abs('paper/main.tex'))).toBe(
      'Accuracy fell to 0.80.\n',
    );
    // A skipped rewrite stays pending so the agent can discard it explicitly.
    expect(
      (await new RegenerationOps(f.workspace, f.session).pendingRewrites()).rewrites,
    ).toHaveLength(1);
    expect(f.platform.state.get('acadus.onboarding.approved')).toBe(false);
  });

  it('testDiscardAllRewrites', async () => {
    const f = fixture('a b c\n');
    f.session.addRewrites([rewriteOf('a b c', 'a b d', 'a b c\n')]);
    const ops = new RegenerationOps(f.workspace, f.session);
    expect(ops.discardRewrite('all')).toEqual({
      rewriteId: 'all',
      applied: false,
      reason: 'discarded 1 rewrite(s)',
    });
    expect((await ops.pendingRewrites()).rewrites).toEqual([]);
    expect((await toolFailure(() => ops.applyRewrite('rw999', null))).message).toBe(
      "No pending rewrite 'rw999'. acadus_list_pending_rewrites lists them.",
    );
  });

  it('discarding one id removes only it, and an unknown id is an error', async () => {
    const f = fixture('a b c\n');
    const ids = [
      ...f.session
        .addRewrites([rewriteOf('a b c', 'a b d', 'a b c\n'), rewriteOf('b c', 'b x', 'a b c\n')])
        .keys(),
    ];
    expect(ids).toEqual(['rw1', 'rw2']);
    const ops = new RegenerationOps(f.workspace, f.session);
    expect(ops.discardRewrite('rw1')).toEqual({
      rewriteId: 'rw1',
      applied: false,
      reason: 'discarded',
    });
    expect((await ops.pendingRewrites()).rewrites.map((r) => r.rewriteId)).toEqual(['rw2']);
    expect((await toolFailure(() => ops.discardRewrite('rw1'))).message).toContain(
      'No pending rewrite',
    );
  });

  it('applies against a CRLF manuscript without breaking the line endings (L10)', async () => {
    const crlf = 'Intro.\r\n\r\nAccuracy rose to 0.91 here.\r\n';
    const f = fixture(crlf);
    const live = await f.platform.documents.readText(f.abs('paper/main.tex'));
    const id = [
      ...f.session
        .addRewrites([
          rewriteOf('Accuracy rose to 0.91 here.', 'Accuracy rose to 0.95 here.', live),
        ])
        .keys(),
    ][0]!;
    const decision = await new RegenerationOps(f.workspace, f.session).applyRewrite(id, null);
    expect(decision.applied, decision.reason ?? '').toBe(true);
    const written = await f.read('paper/main.tex');
    expect(written).toBe('Intro.\r\n\r\nAccuracy rose to 0.95 here.\r\n');
  });

  it('applies a rewrite with unicode text', async () => {
    const uni = 'Genauigkeit: 0,91 für Üç ≈ 😀.\n';
    const f = fixture(uni);
    const id = [
      ...f.session
        .addRewrites([
          rewriteOf('Genauigkeit: 0,91 für Üç ≈ 😀.', 'Genauigkeit: 0,95 für Üç ≈ 😀.', uni),
        ])
        .keys(),
    ][0]!;
    expect((await new RegenerationOps(f.workspace, f.session).applyRewrite(id, null)).applied).toBe(
      true,
    );
    expect(await f.read('paper/main.tex')).toBe('Genauigkeit: 0,95 für Üç ≈ 😀.\n');
  });
});

describe('RegenerationToolset through the toolbox (AGT-42, AGT-24, AGT-26)', () => {
  it('acadus_regenerate asks first, runs after Allow and parks the rewrite as rw1', async () => {
    const f = fixture();
    const second = await regenerateTwice(f);
    expect(second.isError, second.text).toBe(false);
    expectResultShape('acadus_regenerate', second.json);
    const report = second.json as any;
    expect(report.runs).toMatchObject([
      { producerId: 'train', succeeded: true, changedArtifacts: ['acc'], stderrTail: '' },
    ]);
    expect(report.proposedRewrites).toHaveLength(1);
    expect(report.proposedRewrites[0]).toMatchObject({
      rewriteId: 'rw1',
      artifactId: 'acc',
      file: 'paper/main.tex',
      line: 5,
    });
    expect(report.proposedRewrites[0].proposed).toContain('poor generalization');

    const confirmations = f.platform.prompts.calls.filter((c) => c.method === 'confirm');
    expect(confirmations[0]?.args).toMatchObject({
      title: "Acadus: regenerate 'train'",
      message: "An AI agent wants to rerun producer 'train' and propagate its outputs.",
      confirmLabel: 'Allow',
      cancelLabel: 'Deny',
    });
    expect(f.platform.prompts.progress[0]?.options.title).toBe('Acadus: regenerating train');

    const pending = await f.call('acadus_list_pending_rewrites');
    expectResultShape('acadus_list_pending_rewrites', pending.json);
    expect((pending.json as any).rewrites.map((r: any) => r.rewriteId)).toEqual(['rw1']);

    const applied = await f.call('acadus_apply_rewrite', { rewriteId: 'rw1' });
    expectResultShape('acadus_apply_rewrite', applied.json);
    expect(applied.json).toEqual({ rewriteId: 'rw1', applied: true, reason: null });
    expect(await f.read('paper/main.tex')).toContain('poor generalization due to overfitting');
    expect(((await f.call('acadus_list_pending_rewrites')).json as any).rewrites).toEqual([]);
  });

  it('editing the sentence first makes apply return applied false with the stale-passage reason', async () => {
    const f = fixture();
    await regenerateTwice(f);
    const live = await f.platform.documents.readText(f.abs('paper/main.tex'));
    await f.platform.documents.replaceText(
      f.abs('paper/main.tex'),
      live.replace('strong', 'solid'),
    );
    const applied = await f.call('acadus_apply_rewrite', { rewriteId: 'rw1' });
    expectResultShape('acadus_apply_rewrite', applied.json);
    expect(applied.json).toMatchObject({
      applied: false,
      reason: expect.stringContaining(
        'changed since rewrite was proposed; regenerate to get a fresh proposal',
      ),
    });
  });

  it('a Deny fails the call with the declined text and nothing runs', async () => {
    const f = fixture();
    await f.graph.rebuild();
    f.platform.prompts.willConfirm(false);
    const outcome = await f.call('acadus_regenerate', { producerId: 'train' });
    expect(outcome).toMatchObject({
      isError: true,
      text: "The user declined: regenerate 'train'.",
    });
    expect(f.execution.ran).toEqual([]);
  });

  it('brave mode skips the question', async () => {
    const f = fixture();
    await f.graph.rebuild();
    f.state.brave = true;
    const outcome = await f.call('acadus_regenerate', { producerId: 'train' });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(f.platform.prompts.calls.filter((c) => c.method === 'confirm')).toHaveLength(0);
    expect(f.execution.ran).toEqual(['train']);
  });

  it('refuses to run when the client gave up while the confirmation was open', async () => {
    const f = fixture();
    await f.graph.rebuild();
    const controller = new AbortController();
    f.platform.prompts.willConfirm(() => {
      controller.abort();
      return true;
    });
    const outcome = await f.toolbox.call(
      'acadus_regenerate',
      { producerId: 'train' },
      { signal: controller.signal },
    );
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('cancelled while the confirmation was open');
    expect(f.execution.ran).toEqual([]);
  });

  it('validates the producer, the artifact and the runner before it asks', async () => {
    const f = fixture();
    await f.graph.rebuild();
    expect((await f.call('acadus_regenerate', { producerId: 'nope' })).text).toBe(
      "Unknown producer 'nope'. acadus_list_producers lists the declared producers.",
    );
    expect((await f.call('acadus_regenerate', { artifactId: 'nope' })).text).toBe(
      "Unknown artifact 'nope'. acadus_list_artifacts lists the declared artifacts.",
    );
    expect((await f.call('acadus_regenerate', {})).text).toBe('Pass producerId or artifactId.');
    expect(
      (await f.call('acadus_regenerate', { producerId: 'train', target: 'box' })).text,
    ).toContain('A target or parameters need the acadus-exp runner');
    expect(f.platform.prompts.calls).toEqual([]);
  });

  it('acadus_regenerate resolves the producer from an artifact id', async () => {
    const f = fixture();
    await f.graph.rebuild();
    f.state.brave = true;
    const outcome = await f.call('acadus_regenerate', { artifactId: 'acc' });
    expect((outcome.json as any).runs[0].producerId).toBe('train');
  });

  it('regenerate with a target and params reaches the runner and the run fields are reported', async () => {
    const f = fixture();
    await f.graph.rebuild();
    f.execution.kind = 'acadus-exp';
    f.state.brave = true;
    f.execution.handler = async () => ({
      exitCode: 0,
      stdout: '',
      stderr: '',
      durationMs: 3,
      runner: 'acadus-exp',
      runId: 'train-fake-001',
      state: 'finished',
    });
    const outcome = await f.call('acadus_regenerate', {
      producerId: 'train',
      target: 'box',
      params: { lr: '0.5' },
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expectResultShape('acadus_regenerate', outcome.json);
    const run = (outcome.json as any).runs[0];
    expect(run).toMatchObject({
      succeeded: true,
      runner: 'acadus-exp',
      runId: 'train-fake-001',
      state: 'finished',
    });
    expect(f.execution.requests[0]).toMatchObject({ target: 'box', params: { lr: '0.5' } });
    const asked = f.platform.prompts.calls.filter((c) => c.method === 'confirm');
    expect(asked).toHaveLength(0);
  });

  it('the confirmation names the target', async () => {
    const f = fixture();
    await f.graph.rebuild();
    f.execution.kind = 'acadus-exp';
    f.platform.prompts.willConfirm(true);
    await f.call('acadus_regenerate', { producerId: 'train', target: 'box' });
    expect((f.platform.prompts.calls[0]?.args as any).message).toBe(
      "An AI agent wants to rerun producer 'train' on target 'box' and propagate its outputs.",
    );
  });

  it('testRegenerateWithATargetUnderTheBuiltInRunnerIsAnErrorAndRunsNothing', async () => {
    const f = fixture();
    await f.graph.rebuild();
    const ops = new RegenerationOps(f.workspace, f.session);
    const text =
      'A target or parameters need the acadus-exp runner, and this project uses the built-in runner (VS Code setting acadus.runner.kind).';
    expect(
      (await toolFailure(() => ops.regenerate('train', operation({}), 'box', null))).message,
    ).toBe(text);
    expect(
      (await toolFailure(() => ops.regenerate('train', operation({}), null, { lr: '1' }))).message,
    ).toBe(text);
    expect((await toolFailure(() => ops.regenerateAllStale(operation({}), 'box'))).message).toBe(
      text,
    );
    expect(f.execution.ran).toEqual([]);
  });

  it('a run that failed reports the failure code, the stderr tail (last 4000) and the stderr file', async () => {
    const f = fixture();
    await f.graph.rebuild();
    f.state.brave = true;
    f.execution.handler = () => ({
      exitCode: 1,
      stdout: '',
      stderr: `${'e'.repeat(5000)}acadus-exp was not found`,
      durationMs: 1,
      runner: 'acadus-exp',
      failureCode: 'acadus-exp-missing',
      stderrFilePath: '/project/.acadus/runs/x.err',
    });
    const run = ((await f.call('acadus_regenerate', { producerId: 'train' })).json as any).runs[0];
    expect(run).toMatchObject({
      succeeded: false,
      failureCode: 'acadus-exp-missing',
      stderrFile: '.acadus/runs/x.err',
    });
    expect(run.stderrTail).toHaveLength(4001);
    expect(run.stderrTail.endsWith('acadus-exp was not found')).toBe(true);
  });

  it('a command producer refused by the built-in runner reports not-supported (runner behavior is C5)', async () => {
    const f = fixture();
    await f.graph.rebuild();
    f.state.brave = true;
    f.execution.handler = () => ({
      exitCode: 1,
      stdout: '',
      stderr: 'The built-in runner runs Python scripts only.',
      durationMs: 0,
      runner: 'built-in',
      failureCode: 'not-supported',
    });
    const run = ((await f.call('acadus_regenerate', { producerId: 'prep' })).json as any).runs[0];
    expect(run).toMatchObject({ succeeded: false, failureCode: 'not-supported' });
    expect(run.stderrTail).toContain('Python scripts only');
  });

  it('acadus_regenerate_all_stale asks once, reruns the stale producers and lists what is still stale', async () => {
    const f = fixture();
    await f.graph.rebuild();
    f.platform.prompts.willConfirm(true);
    const outcome = await f.call('acadus_regenerate_all_stale');
    expect(outcome.isError, outcome.text).toBe(false);
    expectResultShape('acadus_regenerate_all_stale', outcome.json);
    expect((outcome.json as any).runs.map((r: any) => r.producerId).sort()).toEqual([
      'prep',
      'train',
    ]);
    expect(f.platform.prompts.calls[0]?.args as any).toMatchObject({
      title: 'Acadus: regenerate all stale artifacts',
      message: 'An AI agent wants to rerun every producer with stale artifacts.',
    });
    expect(f.platform.prompts.progress[0]?.options.title).toBe(
      'Acadus: regenerating stale artifacts',
    );
  });

  it('acadus_regenerate_all_stale denied runs nothing, and a target under the built-in runner is refused before the question', async () => {
    const f = fixture();
    await f.graph.rebuild();
    f.platform.prompts.willConfirm(false);
    expect((await f.call('acadus_regenerate_all_stale')).text).toBe(
      'The user declined: regenerate all stale artifacts.',
    );
    expect(f.execution.ran).toEqual([]);
    const before = f.platform.prompts.calls.length;
    expect((await f.call('acadus_regenerate_all_stale', { target: 'box' })).text).toContain(
      'need the acadus-exp runner',
    );
    expect(f.platform.prompts.calls.length).toBe(before);
  });

  it('acadus_propagate_from_outputs asks nothing and proposes no rewrites', async () => {
    const f = fixture();
    await f.graph.rebuild();
    const outcome = await f.call('acadus_propagate_from_outputs', { producerId: 'train' });
    expect(outcome.isError, outcome.text).toBe(false);
    expectResultShape('acadus_propagate_from_outputs', outcome.json);
    expect((outcome.json as any).proposedRewrites).toEqual([]);
    expect(f.platform.prompts.calls.filter((c) => c.method === 'confirm')).toEqual([]);
    expect(f.platform.prompts.progress[0]?.options.title).toBe('Acadus: propagating train');
    expect((await f.call('acadus_propagate_from_outputs', { producerId: 'nope' })).text).toContain(
      'acadus_list_producers',
    );
  });

  it('cancelling the call reaches the running producer through the operation token', async () => {
    const f = fixture();
    await f.graph.rebuild();
    f.state.brave = true;
    let sawCancel = false;
    f.execution.handler = (_p, op) =>
      new Promise((resolve) => {
        op.token.onCancellationRequested(() => {
          sawCancel = true;
          resolve({ exitCode: 143, stdout: '', stderr: '', durationMs: 1, cancelled: true });
        });
      });
    const controller = new AbortController();
    const pending = f.toolbox.call(
      'acadus_regenerate',
      { producerId: 'train' },
      { signal: controller.signal },
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    const outcome = await pending;
    expect(sawCancel).toBe(true);
    expect(JSON.parse(outcome.text).runs[0]).toMatchObject({
      cancelled: true,
      succeeded: false,
    });
  });

  it('a failed run proposes no rewrites and keeps earlier pending ones', async () => {
    const f = fixture();
    await regenerateTwice(f);
    f.execution.handler = () => ({ exitCode: 2, stdout: '', stderr: 'bad', durationMs: 1 });
    f.platform.prompts.willConfirm(true);
    const report = (await f.call('acadus_regenerate', { producerId: 'train' })).json as any;
    expect(report.proposedRewrites).toEqual([]);
    expect(((await f.call('acadus_list_pending_rewrites')).json as any).rewrites).toHaveLength(1);
  });

  it('needs an Acadus project (AGT-21)', async () => {
    const f = opsFixture({ 'paper/main.tex': MAIN }, [producer('train', 's.py', [ACC])]);
    // Kotlin asks first for acadus_regenerate_all_stale and checks the project inside the task.
    f.platform.prompts.willConfirm(true);
    for (const [tool, args] of [
      ['acadus_regenerate', { producerId: 'train' }],
      ['acadus_regenerate_all_stale', {}],
      ['acadus_propagate_from_outputs', { producerId: 'train' }],
    ] as const) {
      expect((await f.call(tool, args)).text, tool).toBe(
        'This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.',
      );
    }
  });

  it('pending rewrites are per project session and gone with a new session', async () => {
    const f = fixture();
    await regenerateTwice(f);
    expect(f.session.pendingRewrites().size).toBe(1);
    const fresh = fixture();
    expect(fresh.session.pendingRewrites().size).toBe(0);
    expect(new CancellationTokenSource().token.isCancellationRequested).toBe(false);
  });
});
