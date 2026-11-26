import * as vscode from 'vscode';
import { type EditorEnv, isTexDocument } from './env';
import { guttersFor, staleValueSpans } from './model';

/** The wait after the last edit before the decorations of a document are computed again. */
export const DECORATION_DEBOUNCE_MS = 120;

interface Types {
  readonly fresh: vscode.TextEditorDecorationType;
  readonly stale: vscode.TextEditorDecorationType;
  readonly tint: vscode.TextEditorDecorationType;
}

function icon(root: vscode.Uri, name: string): vscode.Uri {
  return vscode.Uri.joinPath(root, 'media', 'editor', name);
}

function gutterType(root: vscode.Uri, state: 'fresh' | 'stale'): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    gutterIconSize: 'contain',
    light: { gutterIconPath: icon(root, `gutter-${state}-light.svg`) },
    dark: { gutterIconPath: icon(root, `gutter-${state}-dark.svg`) },
  });
}

/**
 * The gutter marker of a binding (fresh or stale, MAN-21) and the tint of a stale value macro (MAN-22). The
 * marker sits on the line of the binding and its hover is the provenance tooltip of the Kotlin marker; the
 * tint uses the colour `acadus.staleValueBackground`, with a dotted outline in high contrast themes, where a
 * background alone is invisible. Both are applied to the visible editors of `.tex` files, again when the
 * document changes (after a short wait) and when the model has a new snapshot.
 */
export class BindingDecorations implements vscode.Disposable {
  private types: Types;
  private readonly subscriptions: vscode.Disposable[] = [];
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly env: EditorEnv,
    private readonly extensionUri: vscode.Uri,
  ) {
    this.types = this.createTypes();
    this.subscriptions.push(
      vscode.window.onDidChangeVisibleTextEditors(() => this.applyAll()),
      vscode.workspace.onDidChangeTextDocument((event) => this.schedule(event.document)),
      env.onDidChangeModel(() => this.applyAll()),
      vscode.window.onDidChangeActiveColorTheme(() => {
        this.disposeTypes();
        this.types = this.createTypes();
        this.applyAll();
      }),
    );
    this.applyAll();
  }

  private createTypes(): Types {
    const highContrast =
      vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.HighContrast ||
      vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.HighContrastLight;
    return {
      fresh: gutterType(this.extensionUri, 'fresh'),
      stale: gutterType(this.extensionUri, 'stale'),
      tint: vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('acadus.staleValueBackground'),
        borderRadius: '3px',
        ...(highContrast
          ? { border: '1px dotted', borderColor: new vscode.ThemeColor('editorWarning.foreground') }
          : {}),
      }),
    };
  }

  private disposeTypes(): void {
    this.types.fresh.dispose();
    this.types.stale.dispose();
    this.types.tint.dispose();
  }

  private schedule(document: vscode.TextDocument): void {
    if (!isTexDocument(document)) return;
    const key = document.uri.toString();
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        for (const editor of vscode.window.visibleTextEditors) {
          if (editor.document === document) this.apply(editor);
        }
      }, DECORATION_DEBOUNCE_MS),
    );
  }

  private applyAll(): void {
    for (const editor of vscode.window.visibleTextEditors) this.apply(editor);
  }

  /** Set the decorations of an editor now. */
  apply(editor: vscode.TextEditor): void {
    const { document } = editor;
    if (!isTexDocument(document)) return;
    const snapshot = this.env.snapshotOf(document);
    if (!snapshot) return;
    const spans = this.env.spansOf(document);

    // One marker per line; a stale binding wins over a fresh one on the same line. The marker has no hover of
    // its own: the hover provider shows the same text, and a markdown string per line is lexed by the editor
    // on every call, which cost more than the rest of this method together.
    const byLine = new Map<number, 'fresh' | 'stale'>();
    for (const marker of guttersFor(spans, snapshot)) {
      const line = document.positionAt(marker.span.start).line;
      if (byLine.get(line) === 'stale') continue;
      byLine.set(line, marker.state);
    }
    const fresh: vscode.Range[] = [];
    const stale: vscode.Range[] = [];
    for (const [line, state] of byLine) {
      (state === 'fresh' ? fresh : stale).push(new vscode.Range(line, 0, line, 0));
    }
    editor.setDecorations(this.types.fresh, fresh);
    editor.setDecorations(this.types.stale, stale);
    editor.setDecorations(
      this.types.tint,
      staleValueSpans(spans, snapshot).map((span) => this.env.rangeOf(document, span)),
    );
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    for (const subscription of this.subscriptions.splice(0)) subscription.dispose();
    this.disposeTypes();
  }
}
