import * as vscode from 'vscode';
import { writeFile } from 'node:fs/promises';
import { say, sleep } from './common';

export async function run(): Promise<void> {
  await vscode.commands.executeCommand('workbench.action.openDefaultKeybindingsFile');
  await sleep(3000);
  const doc = vscode.window.activeTextEditor?.document;
  const text = doc?.getText() ?? '';
  say('KEYS', 'info', `default keybindings document: ${doc?.uri.toString()} length ${text.length}`);
  await writeFile('/tmp/auditC-default-keybindings.json', text);
  const find = (key: string) => {
    const re = new RegExp(`"key":\\s*"${key.replace(/\+/g, '\\+')}"[^}]*}`, 'gi');
    return [...text.matchAll(re)].map((m) => m[0].replace(/\s+/g, ' ')).slice(0, 6);
  };
  for (const key of ['cmd+shift+b', 'cmd+i', 'cmd+u', 'cmd+alt+shift+r', 'ctrl+shift+b', 'ctrl+i', 'ctrl+u', 'ctrl+alt+shift+r']) {
    say('KEYS', 'info', `${key}: ${JSON.stringify(find(key))}`);
  }
}
