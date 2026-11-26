import type { CommandHandler } from '../commands/CommandRegistry';
import type { AcadusShell } from '../shell/AcadusShell';
import { pdfOf } from './activate';
import { shellCommandIds } from './commands';

/**
 * The handlers of the viewer's commands for the shell's command registry (`commands/handlers/index.ts`). The shell
 * declares `acadus.compile`, `acadus.openPdfPreview` and `acadus.syncTexForward`; `contributions/pdf.json` declares the
 * others. Each handler runs the one `registerPdf` made for this shell.
 */
export const pdfHandlers: Readonly<Record<string, CommandHandler<AcadusShell>>> =
  Object.fromEntries(
    shellCommandIds.map((id) => [
      id,
      (shell: AcadusShell, ...args: readonly unknown[]) => pdfOf(shell).handlers[id](...args),
    ]),
  );
