import { serviceKey } from '../contracts/workspace';
import type { HostedKb } from '../kb/KnowledgeBaseService';

/**
 * What the tools ask of the editor besides asking questions: show a page of the knowledge base, or the
 * trajectory of an idea, in an editor tab. The extension registers it (workstream E6 owns the tabs); without
 * one the tools still work and only skip the showing. Kotlin: `KnowledgeBaseTab.open` and `TrajectoryTab.open`.
 */
export interface KbTabOpener {
  /**
   * Show `route` (a hash route of acadus-kb's web UI: `paper/<id>`, `review`, `x/ideation/session/<id>`, empty for
   * Today) of the project's own knowledge base, or of the hosted knowledge base `hosted`.
   */
  openKnowledgeBase(route: string, hosted?: HostedKb): void | Promise<void>;
  /** Show the trajectory of an idea. */
  openTrajectory(ideaId: string): void | Promise<void>;
}

export const KbTabOpenerKey = serviceKey<KbTabOpener>('acadus.ops.kbTabOpener');
