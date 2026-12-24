import * as vscode from 'vscode';
import type { AcadusShell } from '../shell/AcadusShell';
import { AutoCheckText } from './autoCheckText';
import { AutoRegenOnSave } from './autoRegen';
import { trackCaretContext } from './caretContext';
import { BindingCodeLenses } from './codeLens';
import { BindingDecorations } from './decorations';
import { EditorEnv, TEX_SELECTOR } from './env';
import { BindingHoverProvider } from './hover';
import { BindingInlayHints } from './inlay';
import { registerInternalCommands } from './internalCommands';
import { editorRuntime } from './startupTask';
import { CommentsController } from '../comments/controller';
import { commentsRuntime } from '../comments/runtime';
import { ManifestCompletion, ManifestDiagnostics, MANIFEST_SELECTOR } from './manifestFeatures';
import { BindingDiagnostics } from './problems';
import { PYTHON_SELECTOR, PythonDeclareActions } from './pythonActions';
import { TexQuickFixes } from './quickFixes';

/**
 * The editor features of the extension (workstream E2): for `.tex` files the gutter markers, the code lenses,
 * the inlay hints, the hover, the tint of stale values, the diagnostics with their quick fixes and Bind as
 * Figure; for Python the Declare as artifact quick fix; for the manifest completion and validation; and the
 * saves that regenerate. Every provider reads the model's last snapshot, which is rebuilt off the hot path
 * when the workspace's events say something changed (`EditorModel`).
 */
export function activateEditor(shell: AcadusShell): vscode.Disposable {
  const env = new EditorEnv(shell);
  editorRuntime.start = (workspace) => env.start(workspace);
  const lenses = new BindingCodeLenses(env);
  const hints = new BindingInlayHints(env);
  const manifestCompletion = new ManifestCompletion(env);
  const comments = new CommentsController(shell);
  commentsRuntime.current = comments;

  const disposables: vscode.Disposable[] = [
    env,
    lenses,
    hints,
    registerInternalCommands(shell),
    trackCaretContext(shell),
    new BindingDecorations(env, shell.context.extensionUri),
    new BindingDiagnostics(env),
    new ManifestDiagnostics(env),
    new AutoRegenOnSave(shell),
    new AutoCheckText(shell),
    comments,
    vscode.languages.registerHoverProvider(TEX_SELECTOR, new BindingHoverProvider(env)),
    vscode.languages.registerInlayHintsProvider(TEX_SELECTOR, hints),
    vscode.languages.registerCodeLensProvider(TEX_SELECTOR, lenses),
    vscode.languages.registerCodeActionsProvider(TEX_SELECTOR, new TexQuickFixes(env), {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
    }),
    vscode.languages.registerCodeActionsProvider(PYTHON_SELECTOR, new PythonDeclareActions(env), {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
    }),
    vscode.languages.registerCompletionItemProvider(
      MANIFEST_SELECTOR,
      manifestCompletion,
      ':',
      ' ',
      '-',
    ),
  ];
  return new vscode.Disposable(() => {
    editorRuntime.start = undefined;
    commentsRuntime.current = undefined;
    for (const disposable of disposables.reverse()) disposable.dispose();
  });
}

export { activeTexPromotionEditor } from './promotionEditor';
