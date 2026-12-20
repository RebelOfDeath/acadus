import * as vscode from 'vscode';
import { RecordingWindow, getExtension, waitFor, sleep } from '../../../../packages/extension/test/suite/util';

export { RecordingWindow, getExtension, waitFor, sleep };

/** Prints one line per finding so the runner output can be grepped for `PROBE`. */
export function say(id: string, ok: boolean | 'info', text: string): void {
  console.log(`PROBE ${id} ${ok === 'info' ? 'INFO' : ok ? 'OK  ' : 'FAIL'} ${text.replace(/\n/g, " | ")}`);
}

export async function boot(): Promise<{
  shell: ReturnType<typeof getExtension>['exports']['shell'];
  window: RecordingWindow;
  dispose(): void;
}> {
  const extension = getExtension();
  await extension.activate();
  const shell = extension.exports.shell;
  await shell.workspaces.ready;
  const window = new RecordingWindow();
  const restore = shell.platform.window.substitute(window);
  return { shell, window, dispose: () => restore.dispose() };
}

export const commands = vscode.commands;
