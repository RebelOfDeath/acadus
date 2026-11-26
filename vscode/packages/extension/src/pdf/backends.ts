import type { AcadusWorkspace, Disposable } from '@acadus/core';
import type { BackendProvider } from './context';
import { CoreLatexBackend } from './CoreLatexBackend';
import type { PdfBackend } from './PdfBackend';

/** What the provider needs to know about the folders that Acadus tracks. The shell's `WorkspaceManager` offers it. */
export interface WorkspaceLookup {
  /** The tracked workspace that holds a path, if any. */
  forPath(fsPath: string): AcadusWorkspace | undefined;
  /** Called when tracked folders go away, so their backends are dropped. */
  onRemoved(listener: (removed: readonly AcadusWorkspace[]) => void): Disposable;
}

/**
 * A {@link CoreLatexBackend} for a path inside a folder that Acadus tracks, and the fallback for any other path (a PDF
 * outside every Acadus folder keeps its viewer and SyncTeX, but has no sync mode and no compile state).
 */
export class ShellBackendProvider implements BackendProvider, Disposable {
  private readonly byRoot = new Map<string, CoreLatexBackend>();
  private readonly subscription: Disposable;

  constructor(
    private readonly lookup: WorkspaceLookup,
    private readonly fallback: BackendProvider,
  ) {
    this.subscription = lookup.onRemoved((removed) => {
      for (const w of removed) this.byRoot.delete(w.root);
    });
  }

  forPath(fsPath: string): PdfBackend {
    const workspace = this.lookup.forPath(fsPath);
    return workspace ? this.core(workspace) : this.fallback.forPath(fsPath);
  }

  all(): PdfBackend[] {
    return [...this.byRoot.values(), ...this.fallback.all()];
  }

  dispose(): void {
    this.subscription.dispose();
    this.byRoot.clear();
  }

  private core(workspace: AcadusWorkspace): CoreLatexBackend {
    let backend = this.byRoot.get(workspace.root);
    if (!backend) {
      backend = new CoreLatexBackend(workspace);
      this.byRoot.set(workspace.root, backend);
    }
    return backend;
  }
}
