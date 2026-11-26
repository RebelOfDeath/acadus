import * as vscode from 'vscode';
import { type EditorEnv, isTexDocument } from './env';
import { type CodeLensMode, type LensAction, lensesFor } from './model';

/** The setting that says how many lenses to show. */
export const CODE_LENS_SETTING = 'acadus.editor.codeLens';

export function codeLensMode(): CodeLensMode {
  const value = vscode.workspace.getConfiguration().get<string>(CODE_LENS_SETTING);
  return value === 'all' || value === 'off' ? value : 'attention';
}

/** Title, tooltip and command of a lens action. */
export function commandFor(
  action: LensAction,
  uri: vscode.Uri,
): { title: string; tooltip: string; command: string; arguments: unknown[] } {
  switch (action.type) {
    case 'regenerate':
      return {
        title: '$(sync) Regenerate',
        tooltip: 'Regenerate and Propagate: run the producer, then review the new values',
        command: 'acadus.editor.regenerate',
        arguments: [uri, action.artifactId],
      };
    case 'propagate':
      return {
        title: '$(arrow-down) Use current outputs',
        tooltip:
          'Write the values of the outputs on disk into the manuscript, without running the producer',
        command: 'acadus.propagateFromOutputs',
        arguments: [action.producerId],
      };
    case 'updateToLatest':
      return {
        title: '$(history) Update to latest result',
        tooltip: 'A newer finished run of this experiment exists. Aggregate again and adopt it.',
        command: 'acadus.updateToLatestResult',
        arguments: [action.artifactId],
      };
    case 'explain':
      return {
        title: '$(info) Explain Freshness',
        tooltip: 'Show why this artifact is fresh or stale',
        command: 'acadus.explainFreshness',
        arguments: [action.producerId],
      };
    case 'goToProducer':
      return {
        title: '$(go-to-file) Go to Producer',
        tooltip: 'Open the script that produces this artifact',
        command: 'acadus.goToProducer',
        arguments: [action.artifactId, uri],
      };
  }
}

/**
 * The code lenses above bindings (MAN-21, RUN-44). By default a lens appears where something needs
 * attention and above figure comments; the setting `acadus.editor.codeLens` gives every binding one or none.
 */
export class BindingCodeLenses implements vscode.CodeLensProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly subscriptions: vscode.Disposable[];
  readonly onDidChangeCodeLenses = this.changed.event;

  constructor(private readonly env: EditorEnv) {
    this.subscriptions = [
      env.onDidChangeModel(() => this.changed.fire()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration(CODE_LENS_SETTING)) this.changed.fire();
      }),
    ];
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (!isTexDocument(document)) return [];
    const snapshot = this.env.snapshotOf(document);
    if (!snapshot?.ready) return [];
    // A paragraph ends at a blank line; the number of blank lines before a line numbers its paragraph.
    const blankBefore: number[] = [];
    let blanks = 0;
    for (let line = 0; line < document.lineCount; line += 1) {
      if (document.lineAt(line).isEmptyOrWhitespace) blanks += 1;
      blankBefore.push(blanks);
    }
    const lenses = lensesFor(
      this.env.spansOf(document),
      snapshot,
      (offset) => document.positionAt(offset).line,
      codeLensMode(),
      (offset) => blankBefore[document.positionAt(offset).line] ?? 0,
    );
    return lenses.flatMap((lens) => {
      const position = document.positionAt(lens.offset);
      const range = new vscode.Range(position, position);
      return lens.actions.map(
        (action) => new vscode.CodeLens(range, { ...commandFor(action, document.uri) }),
      );
    });
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
    this.changed.dispose();
  }
}
