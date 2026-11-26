/**
 * The commands of the viewer. The shell declares and routes the first three (`src/contributes/commands.ts`, handlers in
 * `handlers.ts`); the others are declared in `contributions/pdf.json` and registered by `registerPdf`.
 */
export const shellCommandIds = [
  'acadus.compile',
  'acadus.openPdfPreview',
  'acadus.syncTexForward',
] as const;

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
] as const;

export const commandIds = [...shellCommandIds, ...ownCommandIds] as const;

export type ShellCommandId = (typeof shellCommandIds)[number];
export type OwnCommandId = (typeof ownCommandIds)[number];
export type CommandId = ShellCommandId | OwnCommandId;
