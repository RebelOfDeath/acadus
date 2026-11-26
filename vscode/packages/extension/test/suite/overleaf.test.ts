import * as assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import type { AcadusWorkspace } from '@acadus/core';
import { RecordingWindow, getExtension, waitFor } from './util';

const exec = promisify(execFile);
const identity = ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.test'];

/**
 * Pull and push against a bare git repository that stands in for Overleaf: the folder's `paper/` is the
 * manuscript, `ACADUS_OVERLEAF_SEED` is a clone of the remote that this suite edits like a collaborator.
 */
describe('Pull from and Push to Overleaf', () => {
  let workspace: AcadusWorkspace;
  let window: RecordingWindow;
  let restore: { dispose(): void } | undefined;
  const seed = process.env['ACADUS_OVERLEAF_SEED'] ?? '';
  const git = (...args: string[]) => exec('git', [...identity, ...args], { cwd: seed });
  const local = (...segments: string[]) => path.join(workspace.root, 'paper', ...segments);

  before(async () => {
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    const found = extension.exports.shell.workspaces.list()[0];
    assert.ok(found);
    workspace = found;
    window = new RecordingWindow();
    restore = extension.exports.shell.platform.window.substitute(window);
  });

  after(() => restore?.dispose());

  beforeEach(() => {
    window.messages.length = 0;
    window.answer = () => undefined;
  });

  it('pulls a file that a collaborator added and says so', async function () {
    this.timeout(60_000);
    await writeFile(path.join(seed, 'extra.tex'), 'From Overleaf.\n');
    await git('add', '-A');
    await git('commit', '-q', '-m', 'collaborator');
    await git('push', '-q', 'origin', 'main');
    await vscode.commands.executeCommand('acadus.pullFromOverleaf');
    assert.equal(await readFile(local('extra.tex'), 'utf8'), 'From Overleaf.\n');
    const text = window.texts().find((t) => t.startsWith('Overleaf sync'));
    assert.match(text ?? '', /1 file updated from Overleaf\./, window.texts().join('\n'));
    assert.ok(window.progress.some((p) => p.title === 'Pull from Overleaf'));
  });

  it('pushes a local change to the remote', async function () {
    this.timeout(60_000);
    await writeFile(local('notes.tex'), 'Local notes.\n');
    await vscode.commands.executeCommand('acadus.pushToOverleaf');
    await git('pull', '-q', 'origin', 'main');
    assert.equal(await readFile(path.join(seed, 'notes.tex'), 'utf8'), 'Local notes.\n');
    assert.ok(
      window.texts().some((t) => /Push finished\. \d+ files? changed\./.test(t)),
      window.texts().join('\n'),
    );
  });

  it('blocks a push that finds a conflict, offers the Pull command, and resolves through the review', async function () {
    this.timeout(90_000);
    await writeFile(path.join(seed, 'main.tex'), 'Remote edit of main.\n');
    await git('add', '-A');
    await git('commit', '-q', '-m', 'remote main edit');
    await git('push', '-q', 'origin', 'main');
    await writeFile(local('main.tex'), 'Local edit of main.\n');

    // The notification's Pull action runs the Pull command, whose review is accepted with its first button.
    window.answer = (request) => {
      if (request.message.startsWith('Push to Overleaf was blocked')) return 'Pull from Overleaf';
      if (request.modal) return request.buttons[0]?.title;
      return undefined;
    };
    await vscode.commands.executeCommand('acadus.pushToOverleaf');

    const blocked = window.messages.find((m) =>
      m.message.startsWith('Push to Overleaf was blocked'),
    );
    assert.ok(blocked, window.texts().join('\n'));
    assert.match(
      blocked.message,
      /Nothing was pushed: 1 file changed both here and on Overleaf \(main\.tex\)/,
    );
    assert.match(blocked.message, /Run "Acadus: Pull from Overleaf"/);
    assert.deepEqual(
      blocked.buttons.map((b) => b.title),
      ['Pull from Overleaf'],
    );
    // The Pull command ran and opened the review editor; accept the change in it and apply.
    const reviewTabs = () =>
      vscode.window.tabGroups.all
        .flatMap((group) => group.tabs)
        .filter(
          (tab) =>
            tab.input instanceof vscode.TabInputWebview &&
            tab.input.viewType.endsWith('acadus.review'),
        );
    await waitFor(() => reviewTabs().length === 1, 30_000);
    // Commands for the page are dropped until its script runs, and accepting is idempotent: repeat it.
    for (let i = 0; i < 12; i += 1) {
      await vscode.commands.executeCommand('acadus.review.acceptHunk');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await vscode.commands.executeCommand('acadus.review.apply');
    for (let i = 0; i < 80; i += 1) {
      if ((await readFile(local('main.tex'), 'utf8')) === 'Remote edit of main.\n') break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.equal(await readFile(local('main.tex'), 'utf8'), 'Remote edit of main.\n');
  });

  it('says to connect first when no remote is set', async () => {
    const { settings } = workspace.platform;
    const url = settings.get('acadus.overleaf.remoteUrl');
    await settings.update('acadus.overleaf.remoteUrl', undefined, 'workspace');
    try {
      await vscode.commands.executeCommand('acadus.pullFromOverleaf');
      assert.ok(
        window
          .texts()
          .some((t) => t.startsWith('Connect to Overleaf first (Acadus: Connect to Overleaf).')),
        window.texts().join('\n'),
      );
    } finally {
      await settings.update('acadus.overleaf.remoteUrl', url, 'workspace');
    }
  });
});
