import * as assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import * as vscode from 'vscode';
import pkg from '../../package.json';
import { collect, getExtension, sleep, waitFor } from './util';

describe('in a folder without .acadus/manifest.yaml', () => {
  it('stays inactive after startup', async () => {
    const extension = getExtension();
    // Give the host time to evaluate activation events. workspaceContains is checked at startup.
    await sleep(3_000);
    assert.equal(extension.isActive, false);
  });

  it('contributes the Initialize command and the welcome content for the empty state (decision L6)', () => {
    const commands = pkg.contributes.commands.map((c) => c.command);
    assert.ok(commands.includes('acadus.initializeProject'));
    const welcome = pkg.contributes.viewsWelcome.find(
      (w) => w.view === 'acadus.provenance' && w.when.includes('!acadus.hasManifest'),
    );
    assert.ok(welcome?.contents.includes('command:acadus.initializeProject'));
  });

  it('activates when one of its commands runs, and then does nothing in the background', async () => {
    const extension = getExtension();
    const started = performance.now();
    await vscode.commands.executeCommand('acadus.showLog');
    const elapsedMs = Math.round(performance.now() - started);
    await waitFor(() => extension.isActive, 10_000);
    const api = extension.exports;
    console.log(
      `ACTIVATION_TIME by command: activate()=${api.activationMs} ms, ` +
        `executeCommand including activation=${elapsedMs} ms`,
    );
    assert.equal(api.version, pkg.version);
    const { shell } = api;
    await shell.workspaces.ready;
    assert.equal(shell.workspaces.list().length, 0, 'no workspace is tracked without a manifest');
    const [folder] = shell.workspaces.describe().folders;
    assert.ok(folder);
    assert.equal(folder.hasManifest, false);
    assert.equal(folder.tracked, false, 'no file listener runs');
    assert.equal(shell.contextKeys.get('acadus.hasManifest'), false);
    assert.equal(api.statusBar().visible, false);
  });

  it('builds a container on demand for Initialize, which watches nothing and reports no events', async () => {
    const { shell } = getExtension().exports;
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    const workspace = await shell.workspaces.ensure(folder);
    assert.equal(workspace.root, folder.uri.fsPath);
    assert.equal(shell.workspaces.list().length, 0, 'an on-demand container is not tracked');
    const changes = collect(workspace.platform.events, 'filesChanged');
    try {
      await writeFile(vscode.Uri.joinPath(folder.uri, 'a.py').fsPath, 'x = 1\n');
      await writeFile(
        vscode.Uri.joinPath(folder.uri, 'paper.tex').fsPath,
        '\\documentclass{article}\n',
      );
      await sleep(1_500);
      assert.deepEqual(changes.items, [], 'no file events without a manifest');
    } finally {
      changes.dispose();
    }
  });

  it('starts tracking within seconds when a manifest appears', async () => {
    const { shell } = getExtension().exports;
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    const events: string[] = [];
    const subscription = shell.workspaces.onDidChange((change) => {
      for (const workspace of change.added) events.push(`added ${workspace.name}`);
    });
    try {
      await mkdir(vscode.Uri.joinPath(folder.uri, '.acadus').fsPath, { recursive: true });
      await waitFor(() => shell.contextKeys.get('acadus.hasAcadusDir') === true, 8_000);
      assert.equal(
        shell.contextKeys.get('acadus.hasManifest'),
        false,
        'a bare .acadus does not count',
      );
      assert.equal(shell.workspaces.list().length, 0);
      await writeFile(
        vscode.Uri.joinPath(folder.uri, '.acadus', 'manifest.yaml').fsPath,
        'version: 1\nproducers: []\n',
      );
      await waitFor(() => shell.workspaces.list().length === 1, 8_000);
      assert.equal(shell.contextKeys.get('acadus.hasManifest'), true);
      assert.deepEqual(events, [`added ${folder.name}`]);
      assert.equal(shell.workspaces.describe().folders[0]?.tracked, true);
      assert.equal(getExtension().exports.statusBar().visible, true);
      // The same container that Initialize used is now the tracked one.
      assert.equal(shell.workspaces.list()[0]?.root, folder.uri.fsPath);
    } finally {
      subscription.dispose();
    }
  });
});
