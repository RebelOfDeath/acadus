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
import type { BackendProvider } from './context';
import type { PdfBackend } from './PdfBackend';
import { SyncTexCliBackend } from './SyncTexCliBackend';

const latex = (root: string): vscode.WorkspaceConfiguration =>
  vscode.workspace.getConfiguration('acadus.latex', vscode.Uri.file(root));

/**
 * One {@link SyncTexCliBackend} per workspace folder, created on first use. A PDF outside every folder gets a
 * backend rooted at its own folder. This is the backend of the folders that Acadus does not track, and of the
 * integration test host.
 */
export class CliBackendProvider implements BackendProvider {
  private readonly byRoot = new Map<string, SyncTexCliBackend>();
  private readonly runner: ProcessRunner;
  private readonly fs: FileSystem;

  constructor(log: Logger) {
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
        engine: () => latex(root).get<string>('engine', 'latexmk'),
        rootDocument: () => latex(root).get<string>('rootDocument', ''),
        timeoutSeconds: () => {
          const v = vscode.workspace
            .getConfiguration('acadus', vscode.Uri.file(root))
            .get<number>('executionTimeout', 600);
          return Number.isFinite(v) && v > 0 ? v : 600;
        },
      });
      this.byRoot.set(root, b);
    }
    return b;
  }

  all(): PdfBackend[] {
    return [...this.byRoot.values()];
  }
}
