import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import pkg from '../../package.json';
import { getExtension, waitFor } from './util';

describe('in a folder with .acadus/manifest.yaml', () => {
  it('opens the temporary copy of the fixture project', async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder, 'a workspace folder is open');
    assert.ok(folder.uri.fsPath.includes(' '), 'the project path has a space');
    const manifest = await vscode.workspace.fs.readFile(
      vscode.Uri.joinPath(folder.uri, '.acadus', 'manifest.yaml'),
    );
    assert.match(Buffer.from(manifest).toString('utf8'), /version: 1/);
  });

  it('activates on its own because of workspaceContains', async () => {
    const extension = getExtension();
    const observedAfterMs = await waitFor(() => extension.isActive, 30_000);
    const api = extension.exports;
    assert.equal(api.version, pkg.version);
    // The numbers below are the activation time record for this run.
    console.log(
      `ACTIVATION_TIME activate()=${api.activationMs} ms, ` +
        `host uptime at end of activate=${api.hostUptimeMs} ms, ` +
        `first seen active by the test after ${observedAfterMs} ms`,
    );
    assert.ok(api.activationMs < 500, `activate() took ${api.activationMs} ms`);
  });

  it('registers acadus.showVersion and the command returns the version', async () => {
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes('acadus.showVersion'));
    const result = await vscode.commands.executeCommand<string>('acadus.showVersion');
    assert.equal(result, pkg.version);
  });

  it('contributes the command with the Acadus category', () => {
    const contributed = (getExtension().packageJSON as typeof pkg).contributes.commands;
    assert.deepEqual(
      contributed.map((c) => `${c.category}: ${c.title}`),
      ['Acadus: Show Version'],
    );
  });
});
