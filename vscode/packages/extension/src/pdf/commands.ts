/** The ids of the commands `registerPdf` handles. */
export const commandIds = [
  'acadus.compile',
  'acadus.openPdfPreview',
  'acadus.syncTexForward',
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

export type CommandId = (typeof commandIds)[number];
