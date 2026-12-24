import * as vscode from 'vscode';
import { type AcadusWorkspace, TextCheckServiceKey } from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';

/** Saves that come within this time of each other are read together. */
export const AUTO_CHECK_DEBOUNCE_MS = 3000;

/**
 * Checks the text of a `.tex` file after it was saved, when the setting `acadus.rules.findClaims` is `automatic`.
 * Off by default, since it calls a model. Only paragraphs that changed are read, and new findings come as one
 * notification with a Review button.
 */
export class AutoCheckText implements vscode.Disposable {
  private readonly subscription: vscode.Disposable;
  private readonly pending = new Map<string, { workspace: AcadusWorkspace; file: string }>();
  /** Findings already announced, so that a save does not repeat them. */
  private readonly announced = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(private readonly shell: AcadusShell) {
    this.subscription = vscode.workspace.onDidSaveTextDocument((document) => this.saved(document));
  }

  private saved(document: vscode.TextDocument): void {
    if (this.disposed || document.uri.scheme !== 'file' || !/\.tex$/i.test(document.uri.fsPath)) {
      return;
    }
    const workspace = this.shell.workspaces.forUri(document.uri);
    if (workspace?.platform.settings.get('acadus.rules.findClaims') !== 'automatic') return;
    const file = workspace.relativeOf(document.uri.fsPath);
    if (file === undefined || !document.getText().includes('\\acadusvalue')) return;
    this.pending.set(document.uri.fsPath, { workspace, file });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.running = this.running.then(() => this.flush()).catch(() => undefined);
    }, AUTO_CHECK_DEBOUNCE_MS);
  }

  private async flush(): Promise<void> {
    const files = [...this.pending.values()];
    this.pending.clear();
    for (const { workspace, file } of files) {
      if (this.disposed || workspace.isDisposed) continue;
      try {
        await this.check(workspace, file);
      } catch (error) {
        this.shell.log.warn(
          `Check text on save failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async check(workspace: AcadusWorkspace, file: string): Promise<void> {
    const report = await this.shell.platform.prompts.withProgress(
      { title: `Checking the text of ${file}`, cancellable: false, location: 'window' },
      (operation) => workspace.get(TextCheckServiceKey).check({ file }, operation),
    );
    for (const failure of report.failures) this.shell.log.warn(`Check text on save: ${failure}`);
    const fresh = report.findings.filter((finding) => !this.announced.has(finding.id));
    if (fresh.length === 0) return;
    for (const finding of fresh) this.announced.add(finding.id);
    void this.shell.notifications
      .rulesProposed(fresh, async () => {
        const { reviewFindings } = await import('./textCheckCommands');
        const open = await workspace.get(TextCheckServiceKey).pending();
        await reviewFindings(
          this.shell,
          workspace,
          open.filter((finding) => finding.file === file),
        );
      })
      .catch(() => undefined);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    this.subscription.dispose();
  }
}
