import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { AcadusWorkspace } from '@acadus/core';
import { ScriptedPrompts } from '@acadus/core/testing';
import { runImport } from '../../src/import';
import { getExtension, waitFor } from './util';

/**
 * Runs in a window opened on a copy of fixtures/pycharm-project (ACADUS_SUITE=import). The confirmation is
 * scripted, since a modal in a real window cannot be clicked from a test; everything it writes goes
 * through the extension's real settings, state and file system.
 */
describe('Import Settings from PyCharm', () => {
  let workspace: AcadusWorkspace;
  let folder: vscode.WorkspaceFolder;

  const read = async (relative: string): Promise<Uint8Array> =>
    await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder.uri, ...relative.split('/')));

  async function ideaBytes(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const name of ['acadus.xml', 'acadus-runner.xml']) {
      out[name] = Buffer.from(await read(`.idea/${name}`)).toString('base64');
    }
    return out;
  }

  async function workspaceSettings(): Promise<Record<string, unknown>> {
    return JSON.parse(Buffer.from(await read('.vscode/settings.json')).toString('utf8')) as Record<
      string,
      unknown
    >;
  }

  before(async () => {
    const first = vscode.workspace.workspaceFolders?.[0];
    assert.ok(first, 'a workspace folder is open');
    folder = first;
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    const found = extension.exports.shell.workspaces
      .list()
      .find((candidate) => candidate.root === folder.uri.fsPath);
    assert.ok(found, 'the folder is a tracked Acadus workspace');
    workspace = found;
  });

  it('starts with no Acadus settings in the folder', async () => {
    const config = vscode.workspace.getConfiguration('acadus', folder.uri);
    assert.equal(config.inspect('latex.pdfSync')?.workspaceFolderValue, undefined);
    assert.equal(workspace.platform.state.get('acadus.onboarding.compiled'), false);
  });

  it('writes the imported settings to .vscode/settings.json and the flags to workspace state', async () => {
    const before = await ideaBytes();
    const prompts = new ScriptedPrompts().willConfirm(true).willNotify(undefined);
    const outcome = await runImport(workspace, prompts);
    await outcome.followUp;

    assert.equal(outcome.status, 'imported', JSON.stringify(outcome.failures));
    assert.deepEqual(outcome.failures, []);

    const written = await workspaceSettings();
    assert.equal(written['acadus.latex.pdfSync'], 'auto');
    assert.equal(written['acadus.latex.rootDocument'], 'main.tex');
    assert.equal(written['acadus.overleaf.autoPullMinutes'], 15);
    assert.equal(
      written['acadus.overleaf.remoteUrl'],
      'https://git@git.overleaf.com/6543210abcdef',
    );
    assert.equal(written['acadus.zotero.bibPath'], 'refs & notes.bib');
    assert.equal(written['acadus.runner.kind'], 'built-in');
    assert.equal(written['acadus.manuscript.root'], undefined, 'a default is not written');

    const config = vscode.workspace.getConfiguration('acadus', folder.uri);
    assert.equal(config.get('latex.pdfSync'), 'auto');
    assert.equal(workspace.platform.settings.get('acadus.latex.pdfSync'), 'auto');

    const { state } = workspace.platform;
    assert.equal(state.get('acadus.onboarding.compiled'), true);
    assert.equal(state.get('acadus.onboarding.dismissed'), true);
    assert.equal(state.get('acadus.dismissed.init'), true);
    assert.equal(state.get('acadus.paperTemplate'), 'acm');
    assert.equal(
      state.get('acadus.overleaf.lastSyncedCommit'),
      '0123456789abcdef0123456789abcdef01234567',
    );
    assert.deepEqual(state.get('acadus.kb.agentsConnected'), {
      path: workspace.root,
      version: '1.1.0',
    });
    assert.equal(state.get('acadus.settingsImportOffered'), true);

    assert.deepEqual(await ideaBytes(), before, 'the .idea files are unchanged');
    assert.equal(prompts.callsOf('confirm').length, 1);
  });

  it('writes nothing under .idea and stores no secret', async () => {
    const entries = await vscode.workspace.fs.readDirectory(
      vscode.Uri.joinPath(folder.uri, '.idea'),
    );
    assert.deepEqual(entries.map(([name]) => name).sort(), ['acadus-runner.xml', 'acadus.xml']);
    const secret = await getExtension().exports.shell.context.secrets.get('acadus.ai.apiKey');
    assert.equal(secret, undefined);
  });

  it('has nothing left to import the second time and leaves the settings file alone', async () => {
    const settingsBefore = Buffer.from(await read('.vscode/settings.json')).toString('base64');
    const ideaBefore = await ideaBytes();
    const prompts = new ScriptedPrompts().willNotify(undefined);
    const outcome = await runImport(workspace, prompts);
    await outcome.followUp;
    assert.equal(outcome.status, 'nothing-to-import');
    assert.equal(prompts.callsOf('confirm').length, 0);
    assert.equal(
      Buffer.from(await read('.vscode/settings.json')).toString('base64'),
      settingsBefore,
    );
    assert.deepEqual(await ideaBytes(), ideaBefore);
  });

  it('declining writes nothing', async () => {
    const config = vscode.workspace.getConfiguration('acadus', folder.uri);
    await config.update('latex.pdfSync', undefined, vscode.ConfigurationTarget.WorkspaceFolder);
    const settingsBefore = Buffer.from(await read('.vscode/settings.json')).toString('base64');
    const prompts = new ScriptedPrompts().willConfirm(false);
    const outcome = await runImport(workspace, prompts);
    assert.equal(outcome.status, 'declined');
    assert.equal(
      Buffer.from(await read('.vscode/settings.json')).toString('base64'),
      settingsBefore,
    );
    assert.equal(
      vscode.workspace.getConfiguration('acadus', folder.uri).inspect('latex.pdfSync')
        ?.workspaceFolderValue,
      undefined,
    );
  });
});
