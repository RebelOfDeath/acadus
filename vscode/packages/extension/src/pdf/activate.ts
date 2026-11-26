import type * as vscode from 'vscode';
import type { AcadusShell } from '../shell/AcadusShell';
import { ShellBackendProvider } from './backends';
import { CliBackendProvider } from './cliBackends';
import type { PdfApi } from './register';
import { registerPdf } from './register';

const instances = new WeakMap<AcadusShell, PdfApi>();

/**
 * The PDF viewer as a feature of the shell (`src/shell/features.ts`): the backends come from the tracked folders'
 * services, the log is the `Acadus` channel, and the commands the shell declares are routed to the handlers in
 * `handlers.ts`. A PDF outside the folders that Acadus tracks keeps its viewer and SyncTeX through the `synctex`
 * program.
 */
export function activatePdf(shell: AcadusShell): vscode.Disposable {
  const provider = new ShellBackendProvider(
    {
      forPath: (fsPath) =>
        shell.workspaces
          .list()
          .filter((w) => w.relativeOf(fsPath) !== undefined)
          .sort((a, b) => b.root.length - a.root.length)[0],
      onRemoved: (listener) => shell.workspaces.onDidChange((change) => listener(change.removed)),
    },
    new CliBackendProvider(shell.log),
  );
  const api = registerPdf(shell.context, {
    log: shell.log,
    backends: provider,
    registerShellCommands: false,
  });
  instances.set(shell, api);
  return {
    dispose: () => {
      provider.dispose();
      instances.delete(shell);
      api.dispose();
    },
  };
}

/** The viewer of a shell, for the command handlers. The feature activator creates it before any command can run. */
export function pdfOf(shell: AcadusShell): PdfApi {
  const api = instances.get(shell);
  if (!api) throw new Error('The PDF viewer is not active.');
  return api;
}
