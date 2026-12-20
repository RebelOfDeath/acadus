import { lazyHandlers } from '../commands/CommandRegistry';
import { activateImplementation } from '../implementation';
import { activateKnowledgeBase } from '../kb';
import { IMPLEMENTATION_COMMAND_IDS, KB_COMMAND_IDS } from '../kb/commandIds';
import type { AcadusShell } from '../shell/AcadusShell';
import type { Area } from '../shell/areas';

/**
 * The knowledge base, the trajectory, Discuss Result and the implementation commands (E6). The features are the
 * context keys of the knowledge base commands, the banners of plan files and records, and the offer to mark a
 * merged plan implemented. The handlers load on the first command.
 */
export const area: Area = {
  features: [activateKnowledgeBase, activateImplementation],
  handlers: [
    lazyHandlers<AcadusShell>(
      KB_COMMAND_IDS,
      async () => (await import('../kb/handlers')).KB_HANDLERS,
    ),
    lazyHandlers<AcadusShell>(
      IMPLEMENTATION_COMMAND_IDS,
      async () => (await import('../implementation/handlers')).IMPLEMENTATION_HANDLERS,
    ),
  ],
};
