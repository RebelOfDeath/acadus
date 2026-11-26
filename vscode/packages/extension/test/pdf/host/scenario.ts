// Drives the screenshot runs. When ACADUS_PDF_SCENARIO names a JSON file of steps, the host performs them and
// writes marker lines to ACADUS_PDF_EVENTS; the harness (screenshots.mjs) takes a screenshot or clicks inside the
// webview when it sees a marker, then the scenario continues. Test code only: the product has no such hook.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import * as vscode from 'vscode';
import type { PdfApi } from '../../../src/pdf';

type Step =
  | { op: 'sleep'; ms: number }
  | { op: 'marker'; name: string }
  | { op: 'openTex'; file: string; line?: number }
  | { op: 'openPreview' }
  | { op: 'openPdf'; file: string }
  | { op: 'goto'; line: number }
  | { op: 'forward' }
  | { op: 'command'; id: string }
  | { op: 'waitLoaded' }
  | { op: 'waitInverse'; timeoutMs?: number }
  | { op: 'editAppend'; file: string; text: string }
  | { op: 'save' }
  | { op: 'replaceInFile'; file: string; from: string; to: string };

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function runScenarioFromEnv(pdf: PdfApi): Promise<void> {
  const file = process.env['ACADUS_PDF_SCENARIO'];
  const events = process.env['ACADUS_PDF_EVENTS'];
  if (!file || !events) return;
  const steps = (JSON.parse(readFileSync(file, 'utf8')) as { steps: Step[] }).steps;
  let markers = 0;
  /** Writes a marker and waits until the harness has dealt with it (a screenshot must show this moment, not a later one). */
  const mark = async (name: string): Promise<void> => {
    const n = ++markers;
    appendFileSync(events, JSON.stringify({ t: Date.now(), kind: 'marker', n, name }) + '\n');
    const deadline = Date.now() + 30_000;
    while (!existsSync(`${events}.ack${n}`) && Date.now() < deadline) await sleep(50);
  };
  await sleep(1500);
  for (const step of steps) {
    switch (step.op) {
      case 'sleep':
        await sleep(step.ms);
        break;
      case 'marker':
        await mark(step.name);
        break;
      case 'openTex': {
        const doc = await vscode.workspace.openTextDocument(step.file);
        const editor = await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
        if (step.line) {
          const p = new vscode.Position(step.line - 1, 0);
          editor.selection = new vscode.Selection(p, p);
          editor.revealRange(new vscode.Range(p, p), vscode.TextEditorRevealType.InCenter);
        }
        break;
      }
      case 'openPreview':
        await vscode.commands.executeCommand('acadus.openPdfPreview');
        await Promise.all(pdf.liveSessions().map((s) => s.whenLoaded()));
        break;
      case 'openPdf':
        await vscode.commands.executeCommand(
          'vscode.openWith',
          vscode.Uri.file(step.file),
          'acadus.pdfViewer',
        );
        break;
      case 'goto': {
        const editor = vscode.window.activeTextEditor;
        if (!editor) break;
        const p = new vscode.Position(step.line - 1, 0);
        editor.selection = new vscode.Selection(p, p);
        editor.revealRange(new vscode.Range(p, p), vscode.TextEditorRevealType.InCenter);
        break;
      }
      case 'forward':
        await vscode.commands.executeCommand('acadus.syncTexForward');
        break;
      case 'command':
        await vscode.commands.executeCommand(step.id);
        break;
      case 'waitLoaded':
        await Promise.all(
          pdf.liveSessions().map((s) => (s.info.loads > 0 ? Promise.resolve() : s.whenLoaded())),
        );
        break;
      case 'waitInverse': {
        const before = vscode.window.activeTextEditor?.selection.active.line;
        const limit = Date.now() + (step.timeoutMs ?? 8000);
        while (
          Date.now() < limit &&
          vscode.window.activeTextEditor?.selection.active.line === before
        )
          await sleep(100);
        break;
      }
      case 'editAppend': {
        const doc = await vscode.workspace.openTextDocument(step.file);
        const edit = new vscode.WorkspaceEdit();
        edit.insert(doc.uri, new vscode.Position(doc.lineCount, 0), step.text);
        await vscode.workspace.applyEdit(edit);
        break;
      }
      case 'save':
        await vscode.window.activeTextEditor?.document.save();
        break;
      case 'replaceInFile': {
        const text = await readFile(step.file, 'utf8');
        await writeFile(step.file, text.replace(step.from, step.to));
        break;
      }
    }
  }
  appendFileSync(events, JSON.stringify({ t: Date.now(), kind: 'scenario-done' }) + '\n');
}
