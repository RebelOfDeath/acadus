import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import { FakeAcadusKb } from '@acadus/core/testing';
import { RecordingWindow, getExtension, sleep, waitFor } from '../../../../packages/extension/test/suite/util';

async function snapshot(dir: string, base = dir, acc: Record<string, string> = {}): Promise<Record<string, string>> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'literature' || e.name === 'runs') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await snapshot(p, base, acc);
    else acc[path.relative(base, p)] = createHash('sha1').update(await readFile(p)).digest('hex').slice(0, 8);
  }
  return acc;
}

/** Connect Agents twice against the fake acadus-kb: what it lists, and whether the second run changes anything. */
export async function run(): Promise<void> {
  const ext = getExtension();
  await waitFor(() => ext.isActive, 30_000);
  const shell = ext.exports.shell;
  await shell.workspaces.ready;
  const ws = shell.workspaces.list()[0]!;
  const fake = await FakeAcadusKb.create(process.env['ACADUS_FAKE_KB_DIR']!, { version: '2.0.0' });
  void fake;
  const win = new RecordingWindow();
  shell.platform.window.substitute(win);
  await sleep(1000);
  await vscode.commands.executeCommand('acadus.knowledgeBase.connectAgents');
  const first = await snapshot(ws.root);
  const msg1 = win.texts().slice(-1)[0];
  win.messages.length = 0;
  await vscode.commands.executeCommand('acadus.knowledgeBase.connectAgents');
  const second = await snapshot(ws.root);
  const changed = Object.keys({ ...first, ...second }).filter((k) => first[k] !== second[k]);
  console.log(`PROBE ACT-16 first=${JSON.stringify(msg1)} second=${JSON.stringify(win.texts().slice(-1)[0])}`);
  console.log(`PROBE ACT-16 changedByRepeat=${JSON.stringify(changed)} claudeSkill=${Object.keys(second).filter((k) => k.includes('acadus-kb')).join(',') || 'none (the fake CLI installs nothing; the real acadus-kb agent install writes the skill)'}`);
  console.log(`PROBE ACT-16 CLAUDE.md headings=${(await readFile(path.join(ws.root, 'CLAUDE.md'), 'utf8')).split('\n').filter((l) => l.startsWith('## ')).join(' | ')}`);
  console.log(`PROBE ACT-16 calls=${JSON.stringify((await fake.calls()).map((c) => c.join(' ')))}`);
}
