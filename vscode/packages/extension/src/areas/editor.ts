import { lazyHandlers } from '../commands/CommandRegistry';
import { activateEditor } from '../editor';
import type { AcadusShell } from '../shell/AcadusShell';
import type { Area } from '../shell/areas';

/** Editor features for .tex, Python and the manifest: hover, lenses, hints, diagnostics, quick fixes, toggles (E2). */
export const area: Area = {
  features: [activateEditor],
  handlers: [
    lazyHandlers<AcadusShell>(
      [
        'acadus.bindFigure',
        'acadus.toggleBold',
        'acadus.toggleItalic',
        'acadus.toggleUnderline',
        'acadus.toggleLink',
        'acadus.updateToLatestResult',
      ],
      async () => (await import('../editor/handlers')).editorHandlers,
    ),
    lazyHandlers<AcadusShell>(
      ['acadus.reviewRules', 'acadus.suggestWording'],
      async () => (await import('../editor/ruleCommands')).ruleHandlers,
    ),
    lazyHandlers<AcadusShell>(
      ['acadus.checkText'],
      async () => (await import('../editor/textCheckCommands')).textCheckHandlers,
    ),
    lazyHandlers<AcadusShell>(
      [
        'acadus.comments.add',
        'acadus.comments.show',
        'acadus.comments.create',
        'acadus.comments.reply',
        'acadus.comments.resolve',
        'acadus.comments.reopen',
        'acadus.comments.edit',
        'acadus.comments.save',
        'acadus.comments.cancel',
        'acadus.comments.delete',
      ],
      async () => (await import('../comments/handlers')).commentHandlers,
    ),
  ],
};
