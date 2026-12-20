import * as vscode from 'vscode';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { getExtension, say, sleep } from './common';

/** The startup notice goes to the real window, so this reads what the shell logged for it. */
export async function run(): Promise<void> {
  const extension = getExtension();
  await extension.activate();
  const shell = extension.exports.shell;
  await shell.workspaces.ready;
  await sleep(8000);
  const dir = shell.context.logUri.fsPath;
  const files = await readdir(dir).catch(() => [] as string[]);
  let text = '';
  for (const f of files) text += await readFile(path.join(dir, f), 'utf8').catch(() => '');
  const line = text.split('\n').find((l) => /values file not generated/i.test(l));
  say('ACT-91', line !== undefined, `startup log line: ${line?.slice(0, 260)}`);
  void vscode;
}
