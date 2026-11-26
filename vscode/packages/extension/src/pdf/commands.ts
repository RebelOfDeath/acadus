/**
 * The commands of the viewer. The shell declares `acadus.openPdfPreview` and `acadus.syncTexForward` and routes them to
 * the handlers in `handlers.ts`; the others are declared in `contributions/pdf.json` and registered by `registerPdf`.
 * `acadus.compile` is the shell's too (`latex/handlers.ts`): the viewer's Compile button runs it.
 */
export const shellCommandIds = ['acadus.openPdfPreview', 'acadus.syncTexForward'] as const;

export const ownCommandIds = [
  'acadus.pdf.toggleFollowCaret',
  'acadus.pdf.open',
  'acadus.pdf.showCompileLog',
  'acadus.pdf.find',
  'acadus.pdf.zoomIn',
  'acadus.pdf.zoomOut',
  'acadus.pdf.fitWidth',
  'acadus.pdf.useAsDefaultViewer',
  'acadus.pdf.resetDefaultViewer',
  'acadus.pdf.sessions',
] as const;

export const commandIds = [...shellCommandIds, ...ownCommandIds] as const;

export type ShellCommandId = (typeof shellCommandIds)[number];
export type OwnCommandId = (typeof ownCommandIds)[number];
export type CommandId = ShellCommandId | OwnCommandId;
