import * as vscode from 'vscode';
import { type EditorEnv, isTexDocument } from './env';
import { type BindingProblem, problemsFor, ruleProblemsFor } from './model';
import { DIAGNOSTIC_SOURCE } from './problems';
import { FIGURE_COMMENT_ON_LINE } from './bindFigure';
import { lineHasIncludegraphics } from './scan';

function problemDiagnostic(
  env: EditorEnv,
  document: vscode.TextDocument,
  problem: BindingProblem,
  context: vscode.CodeActionContext,
): vscode.Diagnostic | undefined {
  const range = env.rangeOf(document, problem.span);
  return context.diagnostics.find(
    (diagnostic) =>
      diagnostic.source === DIAGNOSTIC_SOURCE &&
      diagnostic.range.isEqual(range) &&
      (typeof diagnostic.code === 'object' ? diagnostic.code.value : diagnostic.code) ===
        problem.code,
  );
}

/**
 * The quick fixes of `.tex` files: Regenerate and Propagate on a stale binding (MAN-27, RUN-45), Propagate from
 * Current Outputs for an output that drifted, Update to the latest result on a superseded value (MAN-26,
 * ACT-44), and Bind as Figure on an `\includegraphics` line that no comment binds yet (ACT-08). The first
 * three belong to the problems on the line of the cursor, so they are offered wherever on the line the cursor
 * is and not only on the squiggle.
 */
export class TexQuickFixes implements vscode.CodeActionProvider {
  constructor(private readonly env: EditorEnv) {}

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    if (!isTexDocument(document)) return [];
    const snapshot = this.env.snapshotOf(document);
    if (!snapshot?.ready) return [];
    const line = range.start.line;
    const actions: vscode.CodeAction[] = [];

    const onLine = problemsFor(this.env.spansOf(document), snapshot).filter(
      (problem) => document.positionAt(problem.span.start).line === line,
    );
    const offeredProducers = new Set<string>();
    for (const problem of onLine) {
      const diagnostic = problemDiagnostic(this.env, document, problem, context);
      const attach = diagnostic ? { diagnostics: [diagnostic] } : {};
      if (problem.kind === 'stale' && problem.producerId !== undefined) {
        if (!offeredProducers.has(problem.producerId)) {
          offeredProducers.add(problem.producerId);
          const regenerate = new vscode.CodeAction(
            'Regenerate and Propagate',
            vscode.CodeActionKind.QuickFix,
          );
          regenerate.command = {
            title: 'Regenerate and Propagate',
            command: 'acadus.editor.regenerate',
            arguments: [document.uri, problem.artifactId],
          };
          regenerate.isPreferred = true;
          Object.assign(regenerate, attach);
          actions.push(regenerate);
        }
        if (problem.reason === 'OUTPUT_DRIFTED') {
          const propagate = new vscode.CodeAction(
            'Propagate from Current Outputs',
            vscode.CodeActionKind.QuickFix,
          );
          propagate.command = {
            title: 'Propagate from Current Outputs',
            command: 'acadus.propagateFromOutputs',
            arguments: [problem.producerId],
          };
          Object.assign(propagate, attach);
          actions.push(propagate);
        }
      }
      if (problem.kind === 'superseded') {
        const update = new vscode.CodeAction(
          'Update to the latest result',
          vscode.CodeActionKind.QuickFix,
        );
        update.command = {
          title: 'Update to the latest result',
          command: 'acadus.updateToLatestResult',
          arguments: [problem.artifactId],
        };
        Object.assign(update, attach);
        actions.push(update);
      }
    }

    for (const problem of ruleProblemsFor(document.getText(), snapshot)) {
      if (document.positionAt(problem.rule.comment.commentStart).line !== line) continue;
      if (problem.code === 'text_rule_broken') {
        const reword = new vscode.CodeAction('Suggest Wording', vscode.CodeActionKind.QuickFix);
        reword.command = {
          title: 'Suggest Wording',
          command: 'acadus.editor.suggestWording',
          arguments: [document.uri, line],
        };
        reword.diagnostics = context.diagnostics.filter(
          (diagnostic) =>
            diagnostic.source === DIAGNOSTIC_SOURCE && diagnostic.code === problem.code,
        );
        actions.push(reword);
        continue;
      }
      if (problem.code !== 'text_rule_needs_review') continue;
      const accept = new vscode.CodeAction('Accept Rule', vscode.CodeActionKind.QuickFix);
      accept.command = {
        title: 'Accept Rule',
        command: 'acadus.editor.acceptRule',
        arguments: [document.uri, line],
      };
      accept.isPreferred = true;
      accept.diagnostics = context.diagnostics.filter(
        (diagnostic) => diagnostic.source === DIAGNOSTIC_SOURCE && diagnostic.code === problem.code,
      );
      actions.push(accept);
    }

    const text = document.lineAt(line).text;
    if (lineHasIncludegraphics(text)) {
      const previous = line > 0 ? document.lineAt(line - 1).text : '';
      if (!FIGURE_COMMENT_ON_LINE.test(previous)) {
        const bind = new vscode.CodeAction('Bind as Figure', vscode.CodeActionKind.QuickFix);
        bind.command = {
          title: 'Bind as Figure',
          command: 'acadus.bindFigure',
          arguments: [document.uri, line],
        };
        actions.push(bind);
      }
    }
    return actions;
  }
}
