import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import pkg from '../../package.json';
import { getExtension, waitFor } from './util';

describe('in a folder without .acadus/manifest.yaml', () => {
  it('stays inactive after startup', async () => {
    const extension = getExtension();
    // Give the host time to evaluate activation events. workspaceContains is checked at startup.
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    assert.equal(extension.isActive, false);
  });

  it('activates when one of its commands runs', async () => {
    const extension = getExtension();
    const started = performance.now();
    const result = await vscode.commands.executeCommand<string>('acadus.showVersion');
    const elapsedMs = Math.round(performance.now() - started);
    await waitFor(() => extension.isActive, 10_000);
    assert.equal(result, pkg.version);
    console.log(
      `ACTIVATION_TIME by command: activate()=${extension.exports.activationMs} ms, ` +
        `executeCommand including activation=${elapsedMs} ms`,
    );
  });
});
