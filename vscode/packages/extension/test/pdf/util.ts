import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import type { PdfHostApi } from './host/main';
import type { ViewerSession } from '../../src/pdf/ViewerSession';

const run = promisify(execFile);

export const HOST_ID = 'acadus-test.acadus-pdf-host';

export async function host(): Promise<PdfHostApi> {
  const ext = vscode.extensions.getExtension<PdfHostApi>(HOST_ID);
  if (!ext) throw new Error(`Extension ${HOST_ID} is not installed in the test host`);
  return ext.isActive ? ext.exports : ext.activate();
}

export function projectRoot(): string {
  const dir = process.env['ACADUS_PDF_PROJECT'];
  if (!dir) throw new Error('ACADUS_PDF_PROJECT is not set');
  return dir;
}

export const paperFile = (name: string): string => path.join(projectRoot(), 'paper', name);

export async function waitFor<T>(
  what: string,
  probe: () => T | undefined | false | Promise<T | undefined | false>,
  timeoutMs = 20_000,
  intervalMs = 50,
): Promise<T> {
  const started = Date.now();
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() - started > timeoutMs)
      throw new Error(`Timed out after ${timeoutMs} ms waiting for ${what}`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

export async function sessionFor(
  api: PdfHostApi,
  pdf: string,
  kind: 'editor' | 'preview',
): Promise<ViewerSession> {
  return waitFor(`a ${kind} session for ${path.basename(pdf)}`, () =>
    api.pdf.liveSessions().find((s) => s.pdfPath === pdf && s.kind === kind),
  );
}

export async function loaded(
  api: PdfHostApi,
  pdf: string,
  kind: 'editor' | 'preview',
): Promise<ViewerSession> {
  const s = await sessionFor(api, pdf, kind);
  try {
    await waitFor(
      `${kind} of ${path.basename(pdf)} to load`,
      () => s.info.loads > 0 && s.info.pages > 0,
    );
  } catch (error) {
    // What the viewer knows when it did not load: the webview's errors and the messages sent to it.
    const info = JSON.stringify({ ...s.info, lastState: undefined, lastTimes: undefined });
    throw new Error(`${(error as Error).message}: ${info}`, { cause: error });
  }
  return s;
}

/** `synctex view` and `synctex edit` run by the test itself, to compute what the viewer should show. */
export async function cliForward(
  line: number,
  tex = 'main.tex',
): Promise<{ page: number; x: number; y: number; h: number }> {
  const { stdout } = await run(
    await tool('synctex'),
    ['view', '-i', `${line}:0:${tex}`, '-o', 'main.pdf'],
    { cwd: path.join(projectRoot(), 'paper') },
  );
  const num = (key: string): number => Number(new RegExp(`^${key}:(.+)$`, 'm').exec(stdout)?.[1]);
  return { page: num('Page'), x: num('x'), y: num('y'), h: num('H') };
}

export async function cliEdit(
  page: number,
  x: number,
  y: number,
): Promise<{ file: string; line: number }> {
  const { stdout } = await run(
    await tool('synctex'),
    ['edit', '-o', `${page}:${x}:${y}:main.pdf`],
    { cwd: path.join(projectRoot(), 'paper') },
  );
  return {
    file: /^Input:(.+)$/m.exec(stdout)?.[1] ?? '',
    line: Number(/^Line:(.+)$/m.exec(stdout)?.[1]),
  };
}

async function tool(name: string): Promise<string> {
  for (const dir of ['/Library/TeX/texbin', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']) {
    try {
      await access(path.join(dir, name));
      return path.join(dir, name);
    } catch {
      /* try the next folder */
    }
  }
  return name;
}

export async function closeAll(): Promise<void> {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

export async function openTex(file: string, line?: number): Promise<vscode.TextEditor> {
  const doc = await vscode.workspace.openTextDocument(file);
  const editor = await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
  if (line !== undefined) {
    const p = new vscode.Position(line - 1, 0);
    editor.selection = new vscode.Selection(p, p);
  }
  return editor;
}

export async function openTexIn(
  file: string,
  column: vscode.ViewColumn,
  line?: number,
): Promise<vscode.TextEditor> {
  const doc = await vscode.workspace.openTextDocument(file);
  const editor = await vscode.window.showTextDocument(doc, column);
  if (line !== undefined) {
    const p = new vscode.Position(line - 1, 0);
    editor.selection = new vscode.Selection(p, p);
  }
  return editor;
}

export function noViewerProblems(s: ViewerSession): string[] {
  return s.info.problems;
}
