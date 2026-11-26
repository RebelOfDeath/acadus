import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ViewState } from './protocol';
import { SyncTeX } from './synctex';
import type { ViewerSession } from './session';

/** Shared state of every viewer: open sessions, the last known view per PDF, SyncTeX, bench log. */
export class Registry {
  readonly sessions = new Set<ViewerSession>();
  /** Equivalent of LaTeXPdfViewStateService: where each PDF was last viewed, so a new panel starts there. */
  readonly lastKnown = new Map<string, ViewState>();
  readonly synctex = new SyncTeX();
  readonly output = vscode.window.createOutputChannel('Acadus Spike PDF');
  /** Time of the last inverse jump; follow-the-cursor ignores the caret move it causes. */
  lastInverseAt = 0;
  private readonly benchDir = process.env['ACADUS_SPIKE_BENCH_DIR'];

  constructor(readonly ctx: vscode.ExtensionContext) {}

  followCursor(): boolean {
    return vscode.workspace.getConfiguration('acadusSpike').get<boolean>('followCursor', false);
  }

  sessionsFor(pdfPath: string): ViewerSession[] {
    const key = norm(pdfPath);
    return [...this.sessions].filter((s) => norm(s.pdfPath) === key);
  }

  /** Appends a JSON line to the bench event log when ACADUS_SPIKE_BENCH_DIR is set. */
  private readonly eventWaiters: { kind: string; resolve: (v: boolean) => void }[] = [];

  /** Resolves true when an event of this kind is logged after the call, false on timeout. */
  waitEvent(kind: string, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const w = { kind, resolve };
      this.eventWaiters.push(w);
      setTimeout(() => {
        const i = this.eventWaiters.indexOf(w);
        if (i >= 0) {
          this.eventWaiters.splice(i, 1);
          resolve(false);
        }
      }, timeoutMs);
    });
  }

  event(kind: string, data: Record<string, unknown> = {}): void {
    for (const w of this.eventWaiters.filter((x) => x.kind === kind)) {
      this.eventWaiters.splice(this.eventWaiters.indexOf(w), 1);
      w.resolve(true);
    }
    this.output.appendLine(`${kind} ${JSON.stringify(data)}`);
    if (!this.benchDir) return;
    try {
      fs.mkdirSync(this.benchDir, { recursive: true });
      fs.appendFileSync(path.join(this.benchDir, 'events.jsonl'), JSON.stringify({ t: Date.now(), kind, ...data }) + '\n');
    } catch {
      /* the bench log is best effort */
    }
  }

  writeResult(name: string, value: unknown): void {
    if (!this.benchDir) return;
    fs.mkdirSync(this.benchDir, { recursive: true });
    fs.writeFileSync(path.join(this.benchDir, `${name}.json`), JSON.stringify(value, null, 2));
  }
}

export function norm(p: string): string {
  const r = path.resolve(p);
  return process.platform === 'win32' || process.platform === 'darwin' ? r.toLowerCase() : r;
}
