import { serviceKey } from '../contracts/workspace';
import type { MigrationPreview } from '../migration/TemplateMigrationService';
import type { OverleafSyncConflict } from '../model/overleaf';
import type { ProposedRewrite } from '../model/propagation';
import type { PaperTemplate } from '../scaffold/PaperTemplate';

/** A template migration waiting for `acadus_apply_template_migration` or `acadus_discard_template_migration`. */
export interface PendingMigration {
  preview: MigrationPreview;
  from: PaperTemplate;
  to: PaperTemplate;
}

/**
 * State that the UI keeps inside a modal dialog between "propose" and "apply" (rewrite approval, Overleaf
 * conflict review, template migration review), held here so an agent can make those decisions across
 * separate MCP calls. In memory only: it does not survive a window reload, and nothing in it is needed for
 * correctness once the decision is made. One per workspace folder, because the extension host lives as long
 * as the window and the MCP server runs in it. Kotlin: `AcadusMcpSession` (parity item AGT-26).
 */
export class McpSession {
  private nextRewriteId = 1;
  private readonly rewrites = new Map<string, ProposedRewrite>();
  private conflicts = new Map<string, OverleafSyncConflict>();
  /** At most one migration is pending at a time. */
  migration: PendingMigration | undefined;

  /** Store the rewrites that change the text and return them keyed by their new ids (`rw1`, `rw2`, ...). */
  addRewrites(proposed: readonly ProposedRewrite[]): Map<string, ProposedRewrite> {
    const added = new Map<string, ProposedRewrite>();
    for (const rewrite of proposed) {
      if (rewrite.originalSentence === rewrite.proposedSentence) continue;
      const id = `rw${this.nextRewriteId++}`;
      this.rewrites.set(id, rewrite);
      added.set(id, rewrite);
    }
    return added;
  }

  pendingRewrites(): Map<string, ProposedRewrite> {
    return new Map(this.rewrites);
  }

  rewrite(id: string): ProposedRewrite | undefined {
    return this.rewrites.get(id);
  }

  removeRewrite(id: string): ProposedRewrite | undefined {
    const found = this.rewrites.get(id);
    this.rewrites.delete(id);
    return found;
  }

  /** Remove every pending rewrite and say how many there were. */
  clearRewrites(): number {
    const count = this.rewrites.size;
    this.rewrites.clear();
    return count;
  }

  /** Replace the outstanding Overleaf conflicts with those of the latest pull or push. */
  setOverleafConflicts(conflicts: readonly OverleafSyncConflict[]): void {
    this.conflicts = new Map(conflicts.map((conflict) => [conflict.path, conflict]));
  }

  overleafConflicts(): Map<string, OverleafSyncConflict> {
    return new Map(this.conflicts);
  }

  removeOverleafConflict(path: string): void {
    this.conflicts.delete(path);
  }
}

export const McpSessionKey = serviceKey<McpSession>('acadus.mcpSession');
