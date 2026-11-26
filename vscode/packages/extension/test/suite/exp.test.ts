import * as assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import type { AcadusWorkspace } from '@acadus/core';
import { getExtension, sleep, waitFor } from './util';

/**
 * The scripted acadus-exp (`ACADUS_FAKE_EXP_DIR`) as the runner, with two valid targets. A run was left in
 * flight before the window opened; the shell finds it again at startup and follows it to its end.
 */
describe('acadus-exp runs and targets', () => {
  let workspace: AcadusWorkspace;
  const fakeDir = process.env['ACADUS_FAKE_EXP_DIR'] ?? '';

  const calls = async (): Promise<string[][]> =>
    (await readFile(path.join(fakeDir, 'calls.log'), 'utf8'))
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as string[]);

  before(async () => {
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    const found = extension.exports.shell.workspaces.list()[0];
    assert.ok(found);
    workspace = found;
  });

  it('follows a run that was in flight when the window opened, to its end', async function () {
    this.timeout(90_000);
    const record = path.join(workspace.root, '.acadus', 'runs', 'summary-fake-001.json');
    let state = '';
    for (let i = 0; i < 300 && state !== 'finished'; i += 1) {
      state = (JSON.parse(await readFile(record, 'utf8')) as { state: string }).state;
      if (state !== 'finished') await sleep(250);
    }
    assert.equal(state, 'finished');
    const statusCalls = (await calls()).filter((call) => call.includes('status'));
    assert.ok(statusCalls.length > 0, 'the resumed run was asked for its status');
  });

  it('asks for a target in Regenerate and Propagate, runs on the choice and remembers it', async function () {
    this.timeout(120_000);
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    const doc = await vscode.workspace.openTextDocument(
      vscode.Uri.joinPath(folder.uri, 'main.tex'),
    );
    const editor = await vscode.window.showTextDocument(doc);
    const line = doc
      .getText()
      .split('\n')
      .findIndex((l) => l.includes('\\acadusvalue{accuracy}'));
    editor.selection = new vscode.Selection(line, 3, line, 3);
    await waitFor(() => vscode.window.activeTextEditor?.document === doc, 5_000);

    // The picker is a real quick pick: move to the second target and accept it.
    const targetListings = async () =>
      (await calls()).filter((call) => call.includes('targets') && call.includes('list')).length;
    const listed = await targetListings();
    const running = vscode.commands.executeCommand('acadus.regenerateElement');
    // The quick pick opens after acadus-exp has listed the targets, and keys sent earlier go nowhere. A fixed
    // pause is too short on a busy machine: wait for the `targets list` call, then leave the answer and the
    // picker a moment to show and take focus.
    for (let i = 0; i < 1_200; i += 1) {
      if ((await targetListings()) > listed) break;
      await sleep(25);
    }
    await sleep(2_000);
    await vscode.commands.executeCommand('workbench.action.quickOpenSelectNext');
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    await running;

    const runCalls = (await calls()).filter(
      (call) => call.includes('run') && call.includes('--detach'),
    );
    const last = runCalls.at(-1) ?? [];
    assert.ok(last.includes('--target'), JSON.stringify(last));
    assert.equal(last[last.indexOf('--target') + 1], 'box');
    assert.deepEqual(workspace.platform.state.get('acadus.lastTargets'), { summary: 'box' });
  });

  it('regenerates the producer a command argument names, with no caret binding (the Regenerate button of Explain Freshness)', async function () {
    this.timeout(120_000);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    assert.equal(
      vscode.window.activeTextEditor,
      undefined,
      'no editor, so no binding on a caret line',
    );
    const before = (await calls()).filter(
      (c) => c.includes('run') && c.includes('--detach'),
    ).length;
    const running = Promise.resolve(
      vscode.commands.executeCommand('acadus.regenerateElement', 'summary'),
    );
    const runCount = async (): Promise<number> =>
      (await calls()).filter((c) => c.includes('run') && c.includes('--detach')).length;
    // Accept the preselected target (the one remembered for the producer). Accepting before the quick pick
    // is open does nothing, so repeat until the run has started.
    for (let i = 0; i < 80 && (await runCount()) === before; i += 1) {
      await sleep(500);
      await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    }
    await running;
    const runs = (await calls()).filter((c) => c.includes('run') && c.includes('--detach'));
    assert.equal(runs.length, before + 1, 'one more run was started');
    const last = runs.at(-1) ?? [];
    assert.ok(last.includes('summary'), JSON.stringify(last));
    assert.ok(last.includes('--target'), JSON.stringify(last));
  });
});
