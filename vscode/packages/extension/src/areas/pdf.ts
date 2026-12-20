import { lazyHandlers } from '../commands/CommandRegistry';
import { activatePdf, shellCommandIds } from '../pdf';
import type { AcadusShell } from '../shell/AcadusShell';
import type { Area } from '../shell/areas';

/** The PDF viewer, the preview beside `.tex` editors and the commands that open it (E3). */
export const area: Area = {
  features: [activatePdf],
  handlers: [
    lazyHandlers<AcadusShell>(
      shellCommandIds,
      async () => (await import('../pdf/handlers')).pdfHandlers,
    ),
  ],
};
