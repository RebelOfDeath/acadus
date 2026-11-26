import {
  type AcadusWorkspace,
  declaredInterpreter,
  type InterpreterLocator,
  type Producer,
  VirtualEnvLocator,
} from '@acadus/core';

/**
 * The part of the Python extension's environment API that Acadus uses (`ms-python.python`, the same
 * surface that `@vscode/python-extension` wraps). Kept as a port so the choice logic is tested without the
 * editor.
 */
export interface PythonEnvironmentsPort {
  /** `false` while the Python extension is missing or not active yet. Never starts it. */
  isReady(): boolean;
  /** Ask the Python extension to start, without waiting for it. */
  requestActivation(): void;
  /** The environment the user selected for a folder: its id and the path it reports (maybe just `python`). */
  activeEnvironmentPath(folderRoot: string): { id: string; path: string } | undefined;
  /** The executable of an environment, or `undefined` when the extension cannot resolve it. */
  resolveExecutable(environment: { id: string; path: string }): Promise<string | undefined>;
  /** Calls `listener` when the selection of a folder (or the set of environments) changes, with the new path. */
  onDidChange(
    listener: (change: { folderRoot?: string; environment?: { id: string; path: string } }) => void,
  ): { dispose(): void };
}

/**
 * {@link InterpreterLocator} that asks the Python extension for the interpreter the user selected for the
 * folder, and falls back to the core default (a `.venv` or `venv` in the project) when the Python extension
 * is absent, not active, or cannot say.
 *
 * - A producer that names its own interpreter keeps it, as the Kotlin code does.
 * - The Python extension's answer can lag behind an environment that was just switched. The locator
 *   remembers the path from the last change event of each folder and prefers it over what the query
 *   returns, so a switch is visible at once.
 * - Resolved executables are cached per environment until a change event, so staleness checks do not make a
 *   round trip each time.
 * - The Python extension is never activated on the way: when it is installed but inactive, the first call
 *   requests activation in the background and uses the fallback.
 */
export class PythonInterpreterLocator implements InterpreterLocator {
  private readonly fallback: InterpreterLocator;
  private readonly latestEvent = new Map<string, { id: string; path: string }>();
  private readonly resolved = new Map<string, string | undefined>();
  private subscription: { dispose(): void } | undefined;
  private activationRequested = false;

  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly python: PythonEnvironmentsPort,
    fallback?: InterpreterLocator,
  ) {
    this.fallback = fallback ?? new VirtualEnvLocator(workspace);
  }

  async locate(producer: Producer | null): Promise<string | undefined> {
    const declared = declaredInterpreter(producer);
    if (declared !== undefined) return declared;
    const selected = await this.selected();
    return selected ?? (await this.fallback.locate(producer));
  }

  private async selected(): Promise<string | undefined> {
    if (!this.python.isReady()) {
      if (!this.activationRequested) {
        this.activationRequested = true;
        this.python.requestActivation();
      }
      return undefined;
    }
    // Subscribe once the Python extension is up, since its events exist only then.
    this.subscription ??= this.python.onDidChange((change) => {
      if (change.folderRoot !== undefined && change.environment !== undefined) {
        this.latestEvent.set(change.folderRoot, change.environment);
      }
      this.resolved.clear();
    });
    const root = this.workspace.root;
    const environment = this.latestEvent.get(root) ?? this.python.activeEnvironmentPath(root);
    if (!environment) return undefined;
    const key = `${environment.id}\n${environment.path}`;
    if (!this.resolved.has(key)) {
      try {
        this.resolved.set(key, await this.python.resolveExecutable(environment));
      } catch {
        // A failing Python extension is no reason to fail a staleness check.
        return undefined;
      }
    }
    return this.resolved.get(key);
  }

  dispose(): void {
    this.subscription?.dispose();
    this.subscription = undefined;
  }
}
