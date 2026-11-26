import * as vscode from 'vscode';
import { PythonArtifactHeuristicsKey } from '@acadus/core';
import type { EditorEnv } from './env';

export const PYTHON_SELECTOR: vscode.DocumentSelector = [{ language: 'python', scheme: 'file' }];

/**
 * "Acadus: Declare as artifact" on a Python call that writes a file the heuristics accept (PRV-18, ACT-42). The
 * answer for a position is remembered for the document version, so moving the cursor along one line and
 * repeated requests from the lightbulb parse the file once. The parser loads on the first request.
 */
export class PythonDeclareActions implements vscode.CodeActionProvider {
  private memo: { key: string; offered: boolean } | undefined;

  constructor(private readonly env: EditorEnv) {}

  async provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range | vscode.Selection,
    _context: vscode.CodeActionContext,
    token: vscode.CancellationToken,
  ): Promise<vscode.CodeAction[]> {
    if (!/\.py$/.test(document.uri.fsPath)) return [];
    const workspace = this.env.workspaceOf(document.uri);
    const heuristics = workspace?.tryGet(PythonArtifactHeuristicsKey);
    if (!workspace || !heuristics) return [];
    const position = range.start;
    const key = `${document.uri.toString()}@${document.version}:${position.line}:${position.character}`;
    let offered: boolean;
    if (this.memo?.key === key) {
      offered = this.memo.offered;
    } else {
      try {
        const candidate = await heuristics.candidateAt(document.getText(), {
          line: position.line,
          character: position.character,
        });
        offered = candidate !== null;
      } catch (error) {
        this.env.shell.log.warn(
          `Looking for an artifact call failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        return [];
      }
      this.memo = { key, offered };
    }
    if (token.isCancellationRequested || !offered) return [];
    const action = new vscode.CodeAction(
      'Acadus: Declare as artifact',
      vscode.CodeActionKind.QuickFix,
    );
    action.command = {
      title: 'Acadus: Declare as artifact',
      command: 'acadus.declareArtifact',
      arguments: [document.uri, new vscode.Range(position, position)],
    };
    return [action];
  }
}
