import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { getExtension, sleep, waitFor } from './util';

/** A workspace file with a folder that has a manifest and one that has none. */
describe('in a multi-root workspace', () => {
  const shell = () => getExtension().exports.shell;

  before(async () => {
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
  });

  it('tracks only the folder with a manifest, with no container for the other', () => {
    assert.equal(vscode.workspace.workspaceFolders?.length, 2);
    const list = shell().workspaces.list();
    assert.equal(list.length, 1);
    assert.equal(list[0]?.root, vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
    const described = shell().workspaces.describe().folders;
    assert.deepEqual(
      described.map((f) => f.tracked),
      [true, false],
    );
  });

  it('asks for a project path when several are tracked, and resolves by file or path', async () => {
    const extra = process.env['ACADUS_EXTRA_FOLDER'];
    assert.ok(extra, 'the runner passes the third folder');
    const count = vscode.workspace.workspaceFolders?.length ?? 0;
    const added = new Promise<void>((resolve) => {
      const subscription = shell().workspaces.onDidChange((change) => {
        if (change.added.length > 0) {
          subscription.dispose();
          resolve();
        }
      });
    });
    assert.ok(
      vscode.workspace.updateWorkspaceFolders(count, 0, {
        uri: vscode.Uri.file(extra),
        name: 'extra',
      }),
    );
    await added;
    assert.equal(
      shell().workspaces.list().length,
      2,
      'the added folder with a manifest is tracked',
    );
    assert.throws(() => shell().resolver.resolve(), /Several Acadus projects are open/);
    const second = shell().workspaces.list()[1];
    assert.ok(second);
    assert.equal(shell().resolver.resolve(`${second.root}/paper/main.tex`).root, second.root);
  });

  it('keeps settings and state of each folder apart', async () => {
    const [a, b] = shell().workspaces.list();
    assert.ok(a && b);
    await a.platform.settings.update('acadus.latex.rootDocument', 'a.tex', 'workspace');
    await b.platform.settings.update('acadus.latex.rootDocument', 'b.tex', 'workspace');
    await a.platform.state.update('acadus.paperTemplate', 'acm');
    try {
      assert.equal(a.platform.settings.get('acadus.latex.rootDocument'), 'a.tex');
      assert.equal(b.platform.settings.get('acadus.latex.rootDocument'), 'b.tex');
      assert.equal(a.platform.state.get('acadus.paperTemplate'), 'acm');
      assert.equal(b.platform.state.get('acadus.paperTemplate'), 'plain');
    } finally {
      await a.platform.settings.update('acadus.latex.rootDocument', undefined, 'workspace');
      await b.platform.settings.update('acadus.latex.rootDocument', undefined, 'workspace');
      await a.platform.state.update('acadus.paperTemplate', undefined);
    }
  });

  it('shows the status of both folders in the tooltip', () => {
    const status = getExtension().exports.statusBar();
    assert.equal(status.visible, true);
    assert.equal(status.tooltip.split('\n').length, 3, status.tooltip);
  });

  it('disposes the workspace of a removed folder', async () => {
    const [first] = shell().workspaces.list();
    assert.ok(first);
    const removed = new Promise<void>((resolve) => {
      const subscription = shell().workspaces.onDidChange((change) => {
        if (change.removed.length > 0) {
          subscription.dispose();
          resolve();
        }
      });
    });
    const index =
      vscode.workspace.workspaceFolders?.findIndex((f) => f.uri.fsPath === first.root) ?? -1;
    assert.ok(index >= 0);
    assert.ok(vscode.workspace.updateWorkspaceFolders(index, 1));
    await removed;
    await sleep(50);
    assert.equal(first.isDisposed, true);
    assert.equal(shell().workspaces.list().length, 1);
    assert.equal(
      shell()
        .workspaces.describe()
        .folders.some((f) => f.root === first.root),
      false,
    );
  });
});
