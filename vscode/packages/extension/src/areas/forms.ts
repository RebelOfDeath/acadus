import { lazyHandlers } from '../commands/CommandRegistry';
import type { AcadusShell } from '../shell/AcadusShell';
import type { Area } from '../shell/areas';

/** The webview forms and the flows around them (E5). The forms load on their first command. */
export const area: Area = {
  handlers: [
    lazyHandlers<AcadusShell>(
      [
        'acadus.initializeProject',
        'acadus.migrateTemplate',
        'acadus.registerProducer',
        'acadus.declareArtifact',
        'acadus.explainFreshness',
        'acadus.openSkillRegistry',
        'acadus.zotero.resolveConflicts',
        'acadus.searchZoteroLibrary',
      ],
      async () => (await import('../forms/handlers')).FORM_HANDLERS,
    ),
  ],
};
