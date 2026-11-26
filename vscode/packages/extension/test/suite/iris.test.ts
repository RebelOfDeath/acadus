import * as assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  ExecutionServiceKey,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
} from '@acadus/core';
import { RecordingWindow, getExtension, waitFor } from './util';

/**
 * A temporary copy of the iris-classification example with stand-ins for its two producers (no numpy or
 * matplotlib needed). Runs through the real command, the real propagation service and the built-in runner.
 * Needs the execution service of workstream C5; without it the suite reports that and stops.
 */
describe('Regenerate All Stale Artifacts on the iris-classification example', () => {
  let workspace: AcadusWorkspace;
  let window: RecordingWindow;
  let restore: { dispose(): void } | undefined;

  before(async function () {
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    const found = extension.exports.shell.workspaces.list()[0];
    assert.ok(found, 'the example is a tracked Acadus workspace');
    workspace = found;
    if (!workspace.has(ExecutionServiceKey)) {
      console.log('SKIPPED: no ExecutionService is registered yet (workstream C5).');
      return this.skip();
    }
    window = new RecordingWindow();
    // Approve every proposed rewrite.
    window.answer = (request) => (request.modal ? request.buttons[0]?.title : undefined);
    restore = extension.exports.shell.platform.window.substitute(window);
  });

  after(() => restore?.dispose());

  const read = async (relative: string) =>
    Buffer.from(
      await vscode.workspace.fs.readFile(
        vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0]!.uri, ...relative.split('/')),
      ),
    ).toString('utf8');

  it('finds the producers of the example at startup and sees its artifacts as stale', async function () {
    this.timeout(60_000);
    const graph = workspace.get(ProvenanceGraphServiceKey);
    await waitFor(() => graph.graph().producers.length === 2, 30_000);
    assert.deepEqual(
      graph
        .graph()
        .producers.map((p) => p.id)
        .sort(),
      ['eda', 'train'],
    );
    const stale = await workspace.get(StalenessDetectorKey).allStale();
    assert.ok(stale.length > 0, 'nothing was produced in this copy yet');
  });

  it('runs both producers, writes the values file, records the runs and leaves nothing stale', async function () {
    this.timeout(120_000);
    const before = await read('acadus-values.tex');
    assert.match(before, /acadus@acc\\endcsname\{84\.44\\%\}/);
    await vscode.commands.executeCommand('acadus.regenerateAllStale');

    const values = await read('acadus-values.tex');
    assert.match(values, /acadus@acc\\endcsname\{93\.33\\%\}/);
    assert.match(values, /acadus@n_configs\\endcsname\{27\}/);
    assert.match(values, /acadus@eda_n_samples\\endcsname\{150\}/);
    assert.ok(JSON.parse(await read('results/metrics.json')) !== null);

    const runs = await readdir(
      vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0]!.uri, '.acadus', 'runs').fsPath,
    );
    assert.ok(
      runs.some((name) => name.endsWith('.json')),
      `run records: ${runs.join(', ')}`,
    );

    const stale = await workspace.get(StalenessDetectorKey).allStale();
    assert.deepEqual(
      stale.filter((s) => s.reason !== 'NONE'),
      [],
    );
    assert.ok(window.progress.some((p) => p.title === 'Regenerating stale artifacts'));
    assert.ok(
      window.texts().some((t) => /^Regenerated 2 producers, \d+ artifacts? updated/.test(t)),
      window.texts().join('\n---\n'),
    );
  });

  it('says nothing is stale when the run is repeated', async function () {
    this.timeout(60_000);
    window.messages.length = 0;
    await vscode.commands.executeCommand('acadus.regenerateAllStale');
    assert.ok(window.texts().includes('Nothing is stale.'), window.texts().join('\n'));
  });
});
