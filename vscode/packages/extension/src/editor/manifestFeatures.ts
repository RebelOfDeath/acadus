import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  type FileCompletion,
  isManifestFile,
  listProjectFiles,
  MANIFEST_KIND_COMPLETIONS,
  manifestCompletionKind,
  MANIFEST_PATH,
  ProvenanceGraphServiceKey,
} from '@acadus/core';
import { excludePredicate } from '../latex/glob';
import type { EditorEnv } from './env';
import { locateProblem } from './manifestProblems';

export const MANIFEST_SELECTOR: vscode.DocumentSelector = [
  { language: 'yaml', pattern: '**/.acadus/manifest.yaml', scheme: 'file' },
  { pattern: '**/.acadus/manifest.yaml', scheme: 'file' },
];

/** The Red Hat YAML extension, which validates the manifest itself through `contributes.yamlValidation`. */
export const REDHAT_YAML_ID = 'redhat.vscode-yaml';

function isManifest(document: vscode.TextDocument): boolean {
  return document.uri.scheme === 'file' && isManifestFile(document.uri.fsPath);
}

/** How long a list of project files is kept for completion, if no file event comes before. */
const FILE_LIST_TTL_MS = 30_000;

/**
 * Completion in the manifest (PRV-15): the kinds after `kind:` and the project's files after `script:`,
 * `path:`, `inputs:` and `- `. The list of files comes from one asynchronous walk that is kept until a file
 * event or the time limit, so a second completion costs no file access.
 */
export class ManifestCompletion implements vscode.CompletionItemProvider {
  private readonly lists = new Map<string, { at: number; files: Promise<FileCompletion[]> }>();
  private readonly watching = new Set<string>();

  constructor(private readonly env: EditorEnv) {}

  /** Forget the kept file lists (a file was created, changed or deleted). */
  invalidate(workspace?: AcadusWorkspace): void {
    if (workspace) this.lists.delete(workspace.root);
    else this.lists.clear();
  }

  async provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<vscode.CompletionItem[]> {
    if (!isManifest(document)) return [];
    const workspace = this.env.workspaceOf(document.uri);
    if (!workspace) return [];
    const kind = manifestCompletionKind(
      document.lineAt(position.line).text.slice(0, position.character),
    );
    if (kind === null) return [];
    if (kind === 'kind') {
      return MANIFEST_KIND_COMPLETIONS.map((item) => {
        const completion = new vscode.CompletionItem(item, vscode.CompletionItemKind.EnumMember);
        completion.detail = 'Acadus artifact kind';
        return completion;
      });
    }
    const files = await this.filesOf(workspace);
    return files.map((file) => {
      const completion = new vscode.CompletionItem(file.path, vscode.CompletionItemKind.File);
      completion.detail = file.extension;
      return completion;
    });
  }

  private filesOf(workspace: AcadusWorkspace): Promise<FileCompletion[]> {
    const kept = this.lists.get(workspace.root);
    if (kept && Date.now() - kept.at < FILE_LIST_TTL_MS) return kept.files;
    const folder = vscode.Uri.file(workspace.root);
    const isExcluded = excludePredicate(
      vscode.workspace.getConfiguration('files', folder).get<Record<string, unknown>>('exclude'),
      vscode.workspace.getConfiguration('search', folder).get<Record<string, unknown>>('exclude'),
    );
    const files = listProjectFiles(workspace.platform.fs, workspace.root, {
      ...(isExcluded
        ? { isExcluded: (relativeFolder: string) => isExcluded(relativeFolder, true) }
        : {}),
    });
    this.lists.set(workspace.root, { at: Date.now(), files });
    if (!this.watching.has(workspace.root)) {
      // The workspace's own file events end the kept list; they are coalesced and cost nothing here.
      this.watching.add(workspace.root);
      workspace.platform.events.on('filesChanged', () => this.lists.delete(workspace.root));
    }
    files.catch(() => this.lists.delete(workspace.root));
    return files;
  }
}

/** The wait after the last edit before the manifest is validated again. */
export const MANIFEST_DEBOUNCE_MS = 250;

/**
 * Diagnostics of the manifest (PRV-16, DSK-03): schema errors from the bundled schema unless the Red Hat
 * YAML extension is installed (it validates through the `yamlValidation` contribution), and the problems the
 * manifest parser reports for the file, placed on the entry they name when it can be found.
 */
export class ManifestDiagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('acadus.manifest');
  private readonly subscriptions: vscode.Disposable[] = [];
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private schema: Promise<unknown> | undefined;

  constructor(private readonly env: EditorEnv) {
    this.subscriptions.push(
      vscode.workspace.onDidOpenTextDocument((document) => this.schedule(document, 0)),
      vscode.workspace.onDidChangeTextDocument((event) =>
        this.schedule(event.document, MANIFEST_DEBOUNCE_MS),
      ),
      vscode.workspace.onDidCloseTextDocument((document) => {
        this.collection.delete(document.uri);
      }),
      vscode.extensions.onDidChange(() => this.updateAll()),
      env.onDidChangeModel(() => this.updateAll()),
    );
    this.updateAll();
  }

  /** Whether the Red Hat YAML extension is installed, so that it does the schema validation. */
  static redHatInstalled(): boolean {
    return vscode.extensions.getExtension(REDHAT_YAML_ID) !== undefined;
  }

  private updateAll(): void {
    for (const document of vscode.workspace.textDocuments) this.schedule(document, 0);
  }

  private schedule(document: vscode.TextDocument, wait: number): void {
    if (!isManifest(document)) return;
    const key = document.uri.toString();
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        void this.update(document);
      }, wait),
    );
  }

  private schemaOf(workspace: AcadusWorkspace): Promise<unknown> {
    this.schema ??= workspace.platform.resources
      .readText('schemas/acadus-manifest.schema.json')
      .then((text) => JSON.parse(text) as unknown);
    return this.schema;
  }

  private async update(document: vscode.TextDocument): Promise<void> {
    if (document.isClosed) return;
    const workspace = this.env.workspaceOf(document.uri);
    if (!workspace) {
      this.collection.delete(document.uri);
      return;
    }
    const text = document.getText();
    const diagnostics: vscode.Diagnostic[] = [];
    const add = (
      start: { line: number; character: number },
      end: { line: number; character: number },
      message: string,
      code: string,
      severity: vscode.DiagnosticSeverity,
    ): void => {
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(start.line, start.character, end.line, end.character),
        message,
        severity,
      );
      diagnostic.source = 'Acadus';
      diagnostic.code = code;
      diagnostics.push(diagnostic);
    };

    if (!ManifestDiagnostics.redHatInstalled()) {
      try {
        const { validateManifest } = await import('./manifestValidation');
        for (const issue of validateManifest(text, await this.schemaOf(workspace))) {
          add(
            issue.start,
            issue.end,
            issue.message,
            issue.code,
            issue.severity === 'error'
              ? vscode.DiagnosticSeverity.Error
              : vscode.DiagnosticSeverity.Warning,
          );
        }
      } catch (error) {
        workspace.platform.log.warn(
          `The manifest could not be validated: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    const yamlErrors = diagnostics.some((d) => d.code === 'yaml-syntax');
    if (!yamlErrors) {
      for (const problem of workspace.tryGet(ProvenanceGraphServiceKey)?.problems() ?? []) {
        if (problem.path !== undefined && problem.path !== null && problem.path !== MANIFEST_PATH)
          continue;
        const range = locateProblem(text, problem.message);
        add(
          range.start,
          range.end,
          problem.message,
          'manifest-problem',
          vscode.DiagnosticSeverity.Warning,
        );
      }
    }
    if (document.isClosed || document.getText() !== text) return;
    this.collection.set(document.uri, diagnostics);
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    for (const subscription of this.subscriptions.splice(0)) subscription.dispose();
    this.collection.dispose();
  }
}
