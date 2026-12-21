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
 */
describe('Regenerate All Stale Artifacts on the iris-classification example', () => {
  let workspace: AcadusWorkspace;
  let window: RecordingWindow;
  let restore: { dispose(): void } | undefined;

  before(async () => {
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    const found = extension.exports.shell.workspaces.list()[0];
    assert.ok(found, 'the example is a tracked Acadus workspace');
    workspace = found;
    assert.ok(workspace.has(ExecutionServiceKey), 'the execution service of C5 is registered');
    window = new RecordingWindow();
    window.answer = (request) => (request.modal ? request.buttons[0]?.title : undefined);
    restore = extension.exports.shell.platform.window.substitute(window);
    // Approve every proposed rewrite: rewrites open in the review editor, which nobody can click here.
    extension.exports.shell.platform.prompts.setReviewer((request) =>
      Promise.resolve({
        files: request.files.map((file) => ({
          path: file.path,
          content: file.incoming,
          hunks: [],
          accepted: true,
        })),
      }),
    );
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

  it('offers to install acadus-exp or use the built-in runner when acadus-exp is missing, and switches only on the click', async function () {
    this.timeout(60_000);
    const { settings } = workspace.platform;
    await settings.update('acadus.runner.kind', 'acadus-exp', 'workspace');
    // A configured path that does not exist is never replaced by another executable.
    await settings.update('acadus.runner.acadusExpExecutable', '/no/such/acadus-exp', 'workspace');
    window.messages.length = 0;
    window.answer = (request) =>
      request.message.startsWith('acadus-exp is not installed') ? 'Use built-in runner' : undefined;
    try {
      await vscode.commands.executeCommand('acadus.regenerateAllStale');
      const missing = window.messages.find((m) =>
        m.message.startsWith('acadus-exp is not installed'),
      );
      assert.ok(missing, window.texts().join('\n---\n'));
      assert.equal(missing.severity, 'error');
      assert.deepEqual(
        missing.buttons.map((b) => b.title),
        ['Install', 'Use built-in runner', 'Settings'],
      );
      await waitFor(() => settings.get('acadus.runner.kind') === 'built-in', 10_000);
      assert.equal(
        settings.inspect('acadus.runner.kind').user,
        undefined,
        'only the folder value changed',
      );
      await waitFor(
        () =>
          window
            .texts()
            .some((t) => t.startsWith('The built-in runner is selected for this project')),
        10_000,
      );
    } finally {
      await settings.update('acadus.runner.acadusExpExecutable', undefined, 'workspace');
      await settings.update('acadus.runner.kind', 'built-in', 'workspace');
      window.answer = (request) => (request.modal ? request.buttons[0]?.title : undefined);
    }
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
