import * as vscode from 'vscode';
import { mkdtemp, writeFile, mkdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FakeAcadusKb } from '@acadus/core/testing';
import { RecordingWindow } from '../../../../packages/extension/test/suite/util';

/**
 * Docs audit probe. Checks two claims of docs/user:
 *  1. knowledge-base.md: Set Up adds `.acadus-kb/` to files.watcherExclude and search.exclude.
 *  2. implementation.md: Approve Plan from the Command Palette with the plan file open takes that file.
 * The project must be a git repo with an Acadus manifest; the knowledge base is a fake acadus-kb.
 */
export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension('JetBrains-Research.acadus')!;
  await ext.activate();
  const shell = (ext.exports as any).shell;
  await shell.workspaces.ready;
  const folder = vscode.workspace.workspaceFolders![0]!;
  const ws = shell.workspaces.list().find((w: any) => w.root === folder.uri.fsPath);
  const window = new RecordingWindow();
  const restore = shell.platform.window.substitute(window);
  const scratch = await mkdtemp(path.join(os.tmpdir(), 'audit-docs-kb-'));
  const fake = await FakeAcadusKb.create(path.join(scratch, 'tool'), { version: '2.0.0' });
  const cfg = vscode.workspace.getConfiguration('acadus', folder.uri);
  await cfg.update('knowledgeBase.executablePath', fake.executable, vscode.ConfigurationTarget.Workspace);

  // 1. Set Up: create.
  window.answer = () => undefined;
  window.pickAnswer = () => 0;
  await vscode.commands.executeCommand('acadus.knowledgeBase.setUp');
  await new Promise((r) => setTimeout(r, 3000));
  const files = vscode.workspace.getConfiguration('files', folder.uri);
  const search = vscode.workspace.getConfiguration('search', folder.uri);
  console.log('PROBE setup messages:', JSON.stringify(window.texts()));
  console.log('PROBE kb toml exists:', await readFile(path.join(folder.uri.fsPath, 'literature', 'acadus-kb.toml'), 'utf8').then(() => true, () => false));
  console.log('PROBE watcherExclude:', JSON.stringify(files.inspect('watcherExclude')?.workspaceValue ?? null));
  console.log('PROBE search.exclude:', JSON.stringify(search.inspect('exclude')?.workspaceValue ?? null));
  console.log('PROBE settings.json:', await readFile(path.join(folder.uri.fsPath, '.vscode', 'settings.json'), 'utf8').catch(() => '(none)'));

  // 2. Approve Plan from the palette with plan B open and two drafts.
  const plans = path.join(folder.uri.fsPath, '.acadus', 'plans');
  await mkdir(plans, { recursive: true });
  const plan = (id: string, title: string) => `---\nid: ${id}\nidea: idea-trust-probe-l5hip2@2\nkb: null\nstatus: draft\ncreated_at: 2026-10-31T09:00:00Z\napproved_at: null\napproved_by: null\n---\n\n# ${title}\n\n## Brief\nBuild it.\n\n## Approach\nDo it.\n\n## Acceptance criteria\n\n- The probe writes out/m.json\n\n\`\`\`yaml smoke\nproducer: probe\n\`\`\`\n\n## Out of scope\n- nothing\n`;
  await writeFile(path.join(plans, 'plan-a-aaaaaa.md'), plan('plan-a-aaaaaa', 'A'));
  await writeFile(path.join(plans, 'plan-b-bbbbbb.md'), plan('plan-b-bbbbbb', 'B'));
  const doc = await vscode.workspace.openTextDocument(path.join(plans, 'plan-b-bbbbbb.md'));
  await vscode.window.showTextDocument(doc);
  window.messages.length = 0;
  window.picks.length = 0;
  window.answer = (r) => (r.modal ? 'Approve' : undefined);
  await vscode.commands.executeCommand('acadus.implementation.approvePlan');
  console.log('PROBE approve (no argument, plan B open): picks shown =', window.picks.length, '; texts =', JSON.stringify(window.texts()));
  restore.dispose();
}
