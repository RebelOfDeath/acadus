import * as vscode from 'vscode';
import type { AcadusShell } from '../shell/AcadusShell';
import { lensesForFile } from './lensModel';

/** The files the banners appear on. */
export const BANNER_SELECTOR: vscode.DocumentSelector = [
  { scheme: 'file', pattern: '**/.acadus/plans/*.md' },
  { scheme: 'file', pattern: '**/.acadus/implementations/*.json' },
];

/** Milliseconds to wait after a change before the lenses are asked for again. */
const REFRESH_DELAY_MS = 150;

/**
 * The banners of plan files and implementation records as CodeLenses on the first line (parity items IMP-22,
 * IMP-23, XC-25). VS Code has no editor banner API, so the sentence is the first lens, without a command, and each
 * action is a lens after it. The lenses read the text of the editor, so an edit of the status in the front matter
 * changes them as it is typed; plans and records changed on disk (an agent writes them) refresh them too.
 */
export class BannerCodeLensProvider implements vscode.CodeLensProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.changed.event;
  private readonly subscriptions: vscode.Disposable[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly shell: AcadusShell) {
    this.subscriptions.push(
      this.changed,
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document.uri.scheme === 'file' && event.document.uri.path.includes('/.acadus/')) {
          this.refreshSoon();
        }
      }),
      vscode.workspace.onDidSaveTextDocument((document) => {
        if (document.uri.path.includes('/.acadus/')) this.refreshSoon();
      }),
    );
  }

  /** Refresh the lenses of every open banner file after the burst of changes is over. */
  refreshSoon(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.changed.fire(), REFRESH_DELAY_MS);
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const workspace = this.shell.workspaces.forUri(document.uri);
    if (!workspace) return [];
    const relative = workspace.relativeOf(document.uri.fsPath);
    if (relative === undefined) return [];
    const specs = lensesForFile(relative, document.getText(), workspace.root);
    if (!specs) return [];
    const range = new vscode.Range(0, 0, 0, 0);
    return specs.map(
      (spec) =>
        new vscode.CodeLens(range, {
          title: spec.title,
          command: spec.command ?? '',
          ...(spec.args ? { arguments: [...spec.args] } : {}),
          ...(spec.tooltip ? { tooltip: spec.tooltip } : {}),
        }),
    );
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const item of this.subscriptions.splice(0)) item.dispose();
  }
}
