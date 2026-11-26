// The test host: a minimal extension that registers the PDF viewer with the contributions of
// contributions/pdf.json and nothing else, so the viewer is tested on its own, without the shell. It stands in for the
// shell's `acadus.compile` with a controller that runs the CLI backend. `runPdfTests.mjs` assembles it into out/pdf-host
// and runs the suites in test/pdf/suite/ inside it.
import * as vscode from 'vscode';
import { CompileController } from './CompileController';
import { CliBackendProvider } from '../../../src/pdf/cliBackends';
import { registerPdf, type PdfApi } from '../../../src/pdf';
import type { PdfBackendEvent } from '../../../src/pdf/PdfBackend';
import { runScenarioFromEnv } from './scenario';

export interface PdfHostApi {
  pdf: PdfApi;
  backends: CliBackendProvider;
  /** Backend events of every folder, in order, for the tests. */
  events: { folder: string; event: PdfBackendEvent }[];
}

export function activate(context: vscode.ExtensionContext): PdfHostApi {
  const backends = new CliBackendProvider({
    trace() {},
    debug() {},
    info() {},
    warn() {},
    error() {},
  });
  const events: PdfHostApi['events'] = [];
  const watched = new Set<string>();
  // The provider creates a backend per folder on first use; subscribe each once.
  const original = backends.forFolder.bind(backends);
  backends.forFolder = (root: string) => {
    const b = original(root);
    if (!watched.has(root)) {
      watched.add(root);
      b.onEvent((event: PdfBackendEvent) => events.push({ folder: root, event }));
    }
    return b;
  };
  const pdf = registerPdf(context, { backends });
  const compiler = new CompileController(backends);
  context.subscriptions.push(
    compiler,
    vscode.commands.registerCommand('acadus.compile', async (arg?: unknown) => {
      const given =
        arg instanceof vscode.Uri ? arg.fsPath : typeof arg === 'string' ? arg : undefined;
      const folders = vscode.workspace.workspaceFolders;
      const target =
        given ??
        vscode.window.activeTextEditor?.document.uri.fsPath ??
        (folders && folders.length === 1 ? folders[0]?.uri.fsPath : undefined);
      if (target) await compiler.compile(target);
    }),
  );
  void runScenarioFromEnv(pdf);
  return { pdf, backends, events };
}

export function deactivate(): void {}
