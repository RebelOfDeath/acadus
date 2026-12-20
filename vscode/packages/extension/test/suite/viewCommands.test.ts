import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { ProvenanceGraphServiceKey } from '@acadus/core';
import { getExtension, waitFor } from './util';

/**
 * The commands of the sidebar views in the real extension, over the iris example. They are registered through the
 * shell's command registry, so each must be wired (not answer "not available in this build yet") and the ones that
 * need no external tool must do their work.
 */
const VIEW_COMMANDS = [
  'acadus.goToManuscript',
  'acadus.cancelRun',
  'acadus.refreshRun',
  'acadus.exportRun',
  'acadus.regenerateOnTarget',
  'acadus.checkTarget',
  'acadus.experiments.refresh',
  'acadus.experiments.run',
  'acadus.experiments.cancel',
  'acadus.experiments.aggregate',
  'acadus.experiments.openFile',
  'acadus.experiments.openLogs',
  'acadus.experiments.promote',
  'acadus.experiments.recordResult',
  'acadus.zotero.refresh',
  'acadus.zotero.addToBibliography',
  'acadus.zotero.addAllInCollection',
  'acadus.zotero.openInZotero',
  'acadus.zotero.openDoi',
  'acadus.zotero.removeFromBibliography',
];

describe('the commands of the sidebar views', () => {
  before(async () => {
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('are all wired in the shell registry', () => {
    const { commands } = getExtension().exports.shell;
    const missing = VIEW_COMMANDS.filter((id) => !commands.isWired(id));
    assert.deepEqual(missing, [], `these commands have no handler: ${missing.join(', ')}`);
  });

  it('go to the manuscript for an artifact, from an id and from a menu context', async () => {
    // The graph is built after activation, so the first attempts may find nothing to open.
    const workspace = getExtension().exports.shell.workspaces.list()[0];
    assert.ok(workspace);
    await waitFor(
      () => workspace.get(ProvenanceGraphServiceKey).producerForArtifact('acc') !== undefined,
      30_000,
    );
    for (const argument of ['acc', { artifactId: 'acc' }, { webview: 'x', artifactId: 'acc' }]) {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await vscode.commands.executeCommand('acadus.goToManuscript', argument);
      await waitFor(() => vscode.window.activeTextEditor !== undefined, 5_000);
      assert.ok(vscode.window.activeTextEditor?.document.uri.fsPath.endsWith('main.tex'));
    }
  });

  it('do nothing and do not throw for a run or an experiment that is not there', async () => {
    await vscode.commands.executeCommand('acadus.cancelRun', 'no-such-run');
    await vscode.commands.executeCommand('acadus.refreshRun', { runId: 'no-such-run' });
    await vscode.commands.executeCommand('acadus.exportRun', 'no-such-run');
    await vscode.commands.executeCommand('acadus.experiments.refresh');
    await vscode.commands.executeCommand('acadus.zotero.refresh');
  });
});
