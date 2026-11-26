import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { SkillRegistryServiceKey, type ReviewRequest, type ReviewResult } from '@acadus/core';
import { getExtension, sleep, waitFor } from './util';

const request: ReviewRequest = {
  title: 'Acadus: Review Changes',
  summary: 'Overleaf changed these files.',
  files: [
    { path: 'paper/main.tex', current: 'a\nb\nc\nd\ne\nf\n', incoming: 'A\nb\nc\nd\ne\nF\n' },
    { path: 'paper/new.tex', current: null, incoming: 'new file\n' },
    { path: 'notes.txt', current: 'old notes\n', incoming: null },
  ],
};

function tabs(viewType: string): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter(
      (tab) =>
        tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith(viewType),
    );
}

describe('the review editor and the forms', () => {
  const prompts = () => getExtension().exports.shell.platform.prompts;

  before(async () => {
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
  });

  afterEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('opens Prompts.review as a webview tab and returns the choices made in the page', async () => {
    const pending: Promise<ReviewResult | undefined> = prompts().review(request);
    await waitFor(() => tabs('acadus.review').length === 1, 15_000);
    // Commands for the page are dropped until its script runs, and "accept change" is idempotent, so repeat
    // it until the page has had time to start. It accepts the first change of the first file.
    for (let i = 0; i < 12; i++) {
      await vscode.commands.executeCommand('acadus.review.acceptHunk');
      await sleep(250);
    }
    await vscode.commands.executeCommand('acadus.review.apply');
    const result = await pending;
    assert.ok(result, 'the review returned a result');
    const [main, created, notes] = result.files;
    assert.equal(main?.path, 'paper/main.tex');
    assert.deepEqual(
      main?.hunks.map((h) => h.accepted),
      [true, false],
    );
    assert.equal(main?.content, 'A\nb\nc\nd\ne\nf\n');
    // Files the user did not touch keep their current state.
    assert.equal(created?.content, null);
    assert.equal(notes?.content, 'old notes\n');
    await waitFor(() => tabs('acadus.review').length === 0, 5_000);
  });

  it('resolves undefined when the user discards', async () => {
    const pending = prompts().review(request);
    await waitFor(() => tabs('acadus.review').length === 1, 15_000);
    await vscode.commands.executeCommand('acadus.review.discard');
    assert.equal(await pending, undefined);
  });

  it('resolves undefined when the tab is closed', async () => {
    const pending = prompts().review(request);
    await waitFor(() => tabs('acadus.review').length === 1, 15_000);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    assert.equal(await pending, undefined);
  });

  it('gives each review its own tab', async () => {
    const first = prompts().review(request);
    const second = prompts().review({ ...request, title: 'Another review' });
    await waitFor(() => tabs('acadus.review').length === 2, 15_000);
    await vscode.commands.executeCommand('acadus.review.discard');
    await vscode.commands.executeCommand('acadus.review.discard');
    assert.deepEqual(await Promise.all([first, second]), [undefined, undefined]);
  });

  it('opens the skill registry form from its command and closes it again', async function () {
    const workspace = getExtension().exports.shell.workspaces.list()[0];
    if (!workspace?.tryGet(SkillRegistryServiceKey)) {
      // The shell registers the services of C7 when the lead wires them (src/shell/registrations.ts).
      this.skip();
    }
    const command = vscode.commands.executeCommand('acadus.openSkillRegistry');
    await waitFor(() => tabs('acadus.form').length === 1, 15_000);
    assert.equal(tabs('acadus.form')[0]?.label, 'Acadus: Skill Registry');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await command;
    assert.equal(tabs('acadus.form').length, 0);
  });
});
