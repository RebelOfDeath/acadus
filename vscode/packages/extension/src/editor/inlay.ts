import * as vscode from 'vscode';
import { type EditorEnv, isTexDocument } from './env';
import { inlayHintsFor } from './model';

/**
 * `= value` after the closing brace of each `\acadusvalue{id}` whose value can be read (MAN-24). VS Code
 * applies `editor.inlayHints.enabled` itself. The hints of a document are asked for by range, so only the
 * visible part is turned into hints.
 */
export class BindingInlayHints implements vscode.InlayHintsProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly subscription: vscode.Disposable;
  readonly onDidChangeInlayHints = this.changed.event;

  constructor(private readonly env: EditorEnv) {
    this.subscription = env.onDidChangeModel(() => this.changed.fire());
  }

  provideInlayHints(document: vscode.TextDocument, range: vscode.Range): vscode.InlayHint[] {
    if (!isTexDocument(document)) return [];
    const snapshot = this.env.snapshotOf(document);
    if (!snapshot) return [];
    const hints: vscode.InlayHint[] = [];
    for (const model of inlayHintsFor(this.env.spansOf(document), snapshot)) {
      const position = document.positionAt(model.offset);
      if (!range.contains(position)) continue;
      const hint = new vscode.InlayHint(position, model.label);
      hint.paddingLeft = true;
      if (model.tooltip !== undefined) hint.tooltip = model.tooltip;
      hints.push(hint);
    }
    return hints;
  }

  dispose(): void {
    this.subscription.dispose();
    this.changed.dispose();
  }
}
