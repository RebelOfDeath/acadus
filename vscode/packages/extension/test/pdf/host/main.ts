// The test host: a minimal extension that registers the PDF viewer with the contributions of
// contributions/pdf.json and nothing else, so the viewer is tested on its own (the shell, E1, is not on this
// branch). `runPdfTests.mjs` assembles it into out/pdf-host and runs the suites in test/pdf/suite/ inside it.
import type * as vscode from 'vscode';
import { CliBackendProvider } from '../../../src/pdf/backends';
import { registerPdf, type PdfApi } from '../../../src/pdf';
import { vscodeSettings } from '../../../src/pdf/vscodeSettings';
import type { PdfBackendEvent } from '../../../src/pdf/PdfBackend';
import { runScenarioFromEnv } from './scenario';

export interface PdfHostApi {
  pdf: PdfApi;
  backends: CliBackendProvider;
  /** Backend events of every folder, in order, for the tests. */
  events: { folder: string; event: PdfBackendEvent }[];
}

export function activate(context: vscode.ExtensionContext): PdfHostApi {
  const backends = new CliBackendProvider(vscodeSettings, {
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
      b.onEvent((event) => events.push({ folder: root, event }));
    }
    return b;
  };
  const pdf = registerPdf(context, { backends });
  void runScenarioFromEnv(pdf);
  return { pdf, backends, events };
}

export function deactivate(): void {}
