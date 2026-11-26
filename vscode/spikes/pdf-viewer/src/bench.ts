import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BenchOptions } from './protocol';
import type { Registry } from './registry';
import type { ViewerSession } from './session';

/**
 * Scenario runner for measurements. When ACADUS_SPIKE_SCENARIO points at a JSON file, the extension
 * runs its steps after start-up and writes events and results under ACADUS_SPIKE_BENCH_DIR.
 */
type Step =
  | { op: 'open'; pdf: string; mode: 'editor' | 'preview'; tex?: string; name: string }
  | { op: 'scroll'; name: string; options?: BenchOptions }
  | { op: 'sleep'; ms: number }
  | { op: 'marker'; name: string }
  | { op: 'hideShow'; hiddenMs: number; name: string }
  | { op: 'forward'; tex: string; line: number; name: string }
  | { op: 'recompile'; tex: string; name: string }
  | { op: 'compile'; name: string }
  | { op: 'goto'; tex: string; line: number; column?: number }
  | { op: 'waitFor'; kind: string; timeoutMs?: number }
  | { op: 'setting'; key: string; value: unknown }
  | { op: 'closeAll' };

interface Scenario {
  steps: Step[];
}

export async function runScenarioFromEnv(registry: Registry, retain: boolean): Promise<void> {
  const file = process.env['ACADUS_SPIKE_SCENARIO'];
  if (!file) return;
  const scenario = JSON.parse(await fs.readFile(file, 'utf8')) as Scenario;
  await sleep(2500);
  registry.event('scenario-start', { file, retain });
  const ctx = { current: undefined as ViewerSession | undefined, pdf: '' };
  try {
    for (const step of scenario.steps) {
      registry.event('step', { ...step });
      await runStep(registry, retain, step, ctx);
    }
  } catch (e) {
    registry.event('scenario-error', { message: (e as Error).message, stack: (e as Error).stack });
  }
  registry.event('scenario-done');
}

async function runStep(registry: Registry, retain: boolean, step: Step, ctx: { current: ViewerSession | undefined; pdf: string }): Promise<void> {
  const { openPreview, compile } = await import('./extension');
  switch (step.op) {
    case 'sleep':
      await sleep(step.ms);
      return;
    case 'marker':
      registry.event('marker', { name: step.name });
      return;
    case 'open': {
      ctx.pdf = step.pdf;
      const t0 = Date.now();
      registry.event('open-begin', { name: step.name });
      if (step.mode === 'editor') {
        const before = new Set(registry.sessions);
        const wait = waitForSession(registry, before);
        await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(step.pdf), 'acadusSpike.pdfViewer');
        ctx.current = await wait;
      } else {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(step.tex ?? ''));
        const editor = await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
        const t1 = Date.now();
        ctx.current = await openPreview(registry, retain, editor);
        registry.event('preview-command-returned', { ms: Date.now() - t1 });
      }
      const s = ctx.current;
      if (!s) throw new Error('no session');
      await s.whenLoaded();
      registry.event('open-done', { name: step.name, ms: Date.now() - t0 });
      return;
    }
    case 'scroll': {
      const s = need(ctx);
      const result = await s.runBench(step.name, step.options ?? {});
      registry.event('scroll-done', { name: step.name, result: result as object });
      return;
    }
    case 'hideShow': {
      const s = need(ctx);
      // Bring another editor to the front of the PDF's editor group so the webview is hidden.
      const col = s.panel.viewColumn ?? vscode.ViewColumn.Two;
      const doc = await vscode.workspace.openTextDocument({ content: 'other tab', language: 'plaintext' });
      await vscode.window.showTextDocument(doc, { viewColumn: col, preview: false });
      registry.event('hidden', { name: step.name });
      await sleep(step.hiddenMs);
      registry.event('showing', { name: step.name });
      const t0 = Date.now();
      let shown: Promise<unknown>;
      // Retained: the webview reports once its visible pages are painted. Not retained: VS Code recreates the
      // webview inside the same panel and the viewer reports its first paint.
      shown = retain ? s.whenShown() : s.whenLoaded();
      if (s.kind === 'editor') await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(ctx.pdf), 'acadusSpike.pdfViewer', col);
      else s.panel.reveal(col, false);
      await shown;
      registry.event('shown-done', { name: step.name, ms: Date.now() - t0, retain });
      return;
    }
    case 'forward': {
      const { forwardSync } = await import('./extension');
      const t0 = Date.now();
      const ok = await forwardSync(registry, step.tex, step.line, ctx.pdf, true);
      registry.event('forward-done', { name: step.name, ok, ms: Date.now() - t0 });
      return;
    }
    case 'compile': {
      const t0 = Date.now();
      const ok = await compile(registry);
      registry.event('compile-done', { name: step.name, ok, ms: Date.now() - t0 });
      return;
    }
    case 'recompile': {
      // Rebuild the PDF from outside the editor (as latexmk -pvc or another tool would) and measure the reload.
      const s = need(ctx);
      const reloaded = s.whenReloaded();
      const t0 = Date.now();
      await new Promise<void>((resolve) => {
        execFile('latexmk', ['-g', '-pdf', '-interaction=nonstopmode', '-synctex=1', path.basename(step.tex)], { cwd: path.dirname(step.tex) }, () => resolve());
      });
      registry.event('recompile-finished', { name: step.name, ms: Date.now() - t0 });
      const report = await Promise.race([reloaded, sleep(8000).then(() => 'timeout')]);
      registry.event('recompile-done', { name: step.name, ms: Date.now() - t0, report: report as object });
      return;
    }
    case 'goto': {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(step.tex));
      const editor = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preserveFocus: false });
      const pos = new vscode.Position(step.line - 1, step.column ?? 0);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
      return;
    }
    case 'waitFor': {
      const t0 = Date.now();
      const got = await registry.waitEvent(step.kind, step.timeoutMs ?? 10_000);
      registry.event('waited', { kind: step.kind, got, ms: Date.now() - t0 });
      return;
    }
    case 'setting': {
      const [section, ...rest] = step.key.split('.');
      await vscode.workspace.getConfiguration(section).update(rest.join('.'), step.value, vscode.ConfigurationTarget.Global);
      return;
    }
    case 'closeAll':
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      return;
  }
}

function need(ctx: { current: ViewerSession | undefined }): ViewerSession {
  if (!ctx.current) throw new Error('no open session');
  return ctx.current;
}

function waitForSession(registry: Registry, before: Set<ViewerSession>): Promise<ViewerSession> {
  return new Promise((resolve) => {
    const iv = setInterval(() => {
      const s = [...registry.sessions].find((x) => !before.has(x));
      if (s) {
        clearInterval(iv);
        resolve(s);
      }
    }, 10);
  });
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export type { BenchOptions };
