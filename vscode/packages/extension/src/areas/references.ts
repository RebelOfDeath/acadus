import type * as vscode from 'vscode';
import { BibConflictContext } from '../references/bibConflicts';
import type { AcadusShell } from '../shell/AcadusShell';
import type { Area } from '../shell/areas';

/** The context key `acadus.bibConflicts` for the Palette entry of Resolve Conflicts, from the tracked folders (C7 `BibSyncService`). */
function activateBibConflicts(shell: AcadusShell): vscode.Disposable {
  const context = new BibConflictContext(shell.contextKeys);
  const attached = new Map(shell.workspaces.list().map((w) => [w.root, context.attach(w)]));
  const subscription = shell.workspaces.onDidChange(({ added, removed }) => {
    for (const workspace of removed) {
      attached.get(workspace.root)?.dispose();
      attached.delete(workspace.root);
    }
    for (const workspace of added) {
      if (!attached.has(workspace.root)) attached.set(workspace.root, context.attach(workspace));
    }
  });
  return {
    dispose: () => {
      subscription.dispose();
      context.dispose();
    },
  };
}

export const area: Area = { features: [activateBibConflicts] };
