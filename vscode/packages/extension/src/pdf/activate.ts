import { type AcadusWorkspace, type Disposable } from '@acadus/core';
import type * as vscode from 'vscode';
import type { AcadusShell } from '../shell/AcadusShell';
import { ShellBackendProvider } from './backends';
import { CliBackendProvider } from './cliBackends';
import type { PdfApi } from './register';
import { registerPdf } from './register';

const instances = new WeakMap<AcadusShell, PdfApi>();

/**
 * The PDF viewer as a feature of the shell (`src/shell/features.ts`): the backends come from the tracked folders'
 * services, the log is the `Acadus` channel, and the commands are routed by the shell's command registry (their
 * handlers are in `handlers.ts`). A folder without Acadus keeps working through the `synctex` and `latexmk` programs.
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

  // Compiles that something else starts (automatic PDF sync, the startup compile) end in an event: show the result.
  const watched = new Map<string, Disposable>();
  const watch = (workspace: AcadusWorkspace): void => {
    if (watched.has(workspace.root)) return;
    watched.set(
      workspace.root,
      provider
        .forPath(workspace.root)
        .onEvent((event) => api.reportCompileEvent(workspace.root, event)),
    );
  };
  const unwatch = (workspace: AcadusWorkspace): void => {
    watched.get(workspace.root)?.dispose();
    watched.delete(workspace.root);
  };
  for (const w of shell.workspaces.list()) watch(w);
  const changes = shell.workspaces.onDidChange((c) => {
    c.removed.forEach(unwatch);
    c.added.forEach(watch);
  });

  return {
    dispose: () => {
      changes.dispose();
      for (const d of watched.values()) d.dispose();
      watched.clear();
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

/**
 * Startup step (XC-51): compile once, quietly, when the manuscript has no PDF. Skipped when no LaTeX compiler can
 * be started, so a machine without one is not told about a failed compile on every open.
 */
export async function compileIfPdfMissing(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
): Promise<void> {
  const backend = new (await import('./CoreLatexBackend')).CoreLatexBackend(workspace);
  if (await backend.hasCompiledPdf()) return;
  if (!(await backend.isCompilerAvailable())) {
    shell.log.info(
      `${workspace.name}: no LaTeX compiler found, skipping the compile for the missing PDF.`,
    );
    return;
  }
  await backend.compileIfPdfMissing();
}
