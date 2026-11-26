import * as assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import {
  AgentEngineRegistryKey,
  type AcadusWorkspace,
} from '@acadus/core';
import { FakeAgentEngine } from '@acadus/core/testing';
import { RecordingWindow, getExtension, sleep, waitFor } from '../../../../packages/extension/test/suite/util';

/** Drives the commands of ACT-01 to ACT-44 that no integration suite covers, in a real window on a copy of the iris example. */
const out = (id: string, text: string): void => console.log(`PROBE ${id} ${text}`);
const tabs = (): string[] =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => `${t.label}|${(t.input as { viewType?: string }).viewType ?? ''}`));

export async function run(): Promise<void> {
  const ext = getExtension();
  await waitFor(() => ext.isActive, 30_000);
  const shell = ext.exports.shell;
  await shell.workspaces.ready;
  const ws: AcadusWorkspace = shell.workspaces.list()[0]!;
  const root = ws.root;
  const win = new RecordingWindow();
  win.answer = (r) => (r.modal ? r.buttons[0]?.title : undefined);
  shell.platform.window.substitute(win);
  const engine = new FakeAgentEngine();
  ws.get(AgentEngineRegistryKey).register(engine);
  const keys = shell.contextKeys;
  const step = async (id: string, fn: () => Promise<void>): Promise<void> => {
    try {
      await fn();
    } catch (e) {
      out(id, `ERROR ${(e as Error).message}`);
    }
  };

  await sleep(1500);
  await step('keys', async () => {
    for (const k of ['kbPresent', 'kbIsServer', 'kbHasHosted', 'kbHasUpstreams', 'runnerIsExp', 'arsConfigured'])
      out('keys', `${k}=${JSON.stringify(keys.get('acadus.' + k))}`);
  });

  await step('ACT-25', async () => {
    const url = 'https://git.overleaf.com/abc123';
    const answers = [url, 'sekret-token-xyz'];
    win.inputAnswer = () => answers.shift();
    win.messages.length = 0;
    await vscode.commands.executeCommand('acadus.connectOverleaf');
    const setting = ws.platform.settings.get('acadus.overleaf.remoteUrl');
    const gi = await readFile(path.join(root, '.gitignore'), 'utf8');
    const leak = await readFile(path.join(root, '.vscode', 'settings.json'), 'utf8');
    const secret = await ws.platform.secrets.get(`acadus.overleaf.token:${url}`);
    const secretDefault = await ws.platform.secrets.get('acadus.overleaf.token:default');
    out('ACT-25', `setting=${setting} secretForUrl=${secret ? 'stored' : 'missing'} default=${secretDefault ? 'stored' : 'missing'} tokenInSettingsFile=${leak.includes('sekret')} gitignore=${JSON.stringify(gi.split('\n').filter((l) => /overleaf/i.test(l)))} texts=${JSON.stringify(win.texts().slice(0, 3))}`);
    await sleep(500);
    out('ACT-25', `overleafConnected key=${keys.get('acadus.overleafConnected')} inputs=${win.inputs.map((i) => i.title + (i.password ? '(password)' : '')).join(';')}`);
  });

  await step('ACT-02', async () => {
    win.picks.length = 0;
    win.messages.length = 0;
    win.answer = (r) => (r.modal ? r.buttons.find((b) => b.title === 'Proceed Anyway')?.title : undefined);
    win.pickAnswer = () => 1;
    engine.reply('Migrated.');
    const pending = vscode.commands.executeCommand('acadus.migrateTemplate');
    await waitFor(() => win.picks.length > 0, 20_000).catch(() => undefined);
    out('ACT-02', `picks=${win.picks.map((p) => p.title + ':' + p.entries.map((e) => e.label).join('/')).join(';')} firstMessage=${JSON.stringify(win.texts()[0]?.slice(0, 60))} buttons=${win.messages[0]?.buttons.map((b) => b.title).join('/')}`);
    // the review opens as a tab once the shadow copy is prepared
    await waitFor(() => tabs().some((t) => t.includes('review')), 90_000).catch(() => undefined);
    out('ACT-02', `review tab=${tabs().filter((t) => t.includes('review')).join(',')} progress=${win.progress.map((p) => p.title).join(';')} jobs=${engine.submitted.length} role=${engine.lastJob?.role}`);
    await vscode.commands.executeCommand('acadus.review.discard');
    await vscode.commands.executeCommand('acadus.review.discard');
    await Promise.race([pending, sleep(20_000)]);
    out('ACT-02', `discard: texts=${JSON.stringify(win.texts().slice(-2))} shadowLeft=${(await readdir(root, { recursive: false })).filter((n) => /shadow|migration/i.test(n)).join(',')}`);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  await step('ACT-09', async () => {
    await ws.platform.settings.update('acadus.citations.mode', 'claude-cli', 'user');
    await sleep(800);
    out('ACT-09', `claude-cli arsConfigured=${keys.get('acadus.arsConfigured')}`);
    engine.submitted.length = 0;
    engine.reply(JSON.stringify({ version: 1, checked: 12, unresolved: [{ key: 'a2020', reason: 'no match' }, { key: 'b2021', reason: 'no DOI' }], warnings: ['one warning'] }));
    void vscode.commands.executeCommand('acadus.checkCitations');
    await waitFor(() => engine.submitted.length > 0, 20_000).catch(() => undefined);
    const job = engine.lastJob;
    out('ACT-09', `job role=${job?.role} profile=${job?.permissions.profile} promptStart=${JSON.stringify(job?.prompt.slice(0, 40))}`);
    await ws.platform.settings.update('acadus.citations.mode', 'off', 'user');
    await sleep(800);
    out('ACT-09', `mode off arsConfigured=${keys.get('acadus.arsConfigured')}`);
  });
  out('done', 'probe finished');
}
