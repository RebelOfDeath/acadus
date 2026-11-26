import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { ACTIVATION_BUDGET_MS } from '../../src/extension';
import { RecordingWindow, getExtension, waitFor } from './util';

/** The folder scan is slow (ACADUS_TEST_SCAN_DELAY_MS): activation must not wait for it. */
describe('activation on a slow file system', () => {
  it('stays inside the budget while the folder scan is still running or took seconds', async () => {
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    const api = extension.exports;
    console.log(
      `ACTIVATION_TIME slow scan: activate()=${api.activationMs} ms, steps=${JSON.stringify(api.activationPhases)}`,
    );
    assert.ok(api.activationMs < ACTIVATION_BUDGET_MS, `activate() took ${api.activationMs} ms`);
  });

  it('lets a command that arrives during the scan wait for it and then act on the folder', async function () {
    this.timeout(60_000);
    const { shell } = getExtension().exports;
    const window = new RecordingWindow();
    const restore = shell.platform.window.substitute(window);
    try {
      // Reindex needs the workspace of the folder, which the scan has not found yet (or just found).
      await vscode.commands.executeCommand('acadus.reindexProject');
      assert.equal(shell.workspaces.list().length, 1, 'the scan finished before the command ran');
      assert.deepEqual(
        window.texts().filter((text) => /No Acadus project is open/.test(text)),
        [],
      );
      assert.ok(
        window.progress.some((p) => p.title === 'Reindexing the provenance graph'),
        'the command ran its work',
      );
    } finally {
      restore.dispose();
    }
  });

  it('reports a scan time that includes the delay, which activation did not wait for', async () => {
    const api = getExtension().exports;
    await api.shell.workspaces.ready;
    await waitFor(() => api.scanMs() !== undefined, 10_000);
    assert.ok((api.scanMs() ?? 0) >= 2_500, `the scan took ${api.scanMs()} ms`);
    assert.ok(api.activationMs < (api.scanMs() ?? 0) / 10);
  });
});
