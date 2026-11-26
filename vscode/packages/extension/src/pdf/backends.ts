import path from 'node:path';
import * as vscode from 'vscode';
import {
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  type FileSystem,
  type Logger,
  type ProcessRunner,
} from '@acadus/core';
import type { BackendProvider, PdfSettings } from './context';
import type { PdfBackend } from './PdfBackend';
import { SyncTexCliBackend } from './SyncTexCliBackend';

/**
 * One {@link SyncTexCliBackend} per workspace folder, created on first use. A PDF outside every folder gets a
 * backend rooted at its own folder. Replaced by an adapter over C3's services when those land.
 */
export class CliBackendProvider implements BackendProvider {
  private readonly byRoot = new Map<string, SyncTexCliBackend>();
  private readonly runner: ProcessRunner;
  private readonly fs: FileSystem;

  constructor(
    private readonly settings: PdfSettings,
    log: Logger,
  ) {
    this.fs = new NodeFileSystem();
    this.runner = new NodeProcessRunner(new NodeEnvironment(), log);
  }

  forPath(fsPath: string): PdfBackend {
    const folder =
      vscode.workspace.getWorkspaceFolder(vscode.Uri.file(fsPath))?.uri.fsPath ??
      path.dirname(fsPath);
    return this.forFolder(folder);
  }

  forFolder(root: string): PdfBackend {
    let b = this.byRoot.get(root);
    if (!b) {
      b = new SyncTexCliBackend({
        root,
        runner: this.runner,
        fs: this.fs,
        engine: () => this.settings.engine(root),
        rootDocument: () => this.settings.rootDocument(root),
        timeoutSeconds: () => this.settings.timeoutSeconds(root),
      });
      this.byRoot.set(root, b);
    }
    return b;
  }

  all(): PdfBackend[] {
    return [...this.byRoot.values()];
  }
}
