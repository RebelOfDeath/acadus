/** The texts of the preview, the same as the plugin's (MAN-54, MAN-55, MAN-58, MAN-61). */
export const TEXT = {
  resolving: 'Resolving PDF…',
  noRoot: 'No root document found. Add a % !TEX root comment or a \\documentclass.',
  noPdf: 'No PDF yet. Compile to preview.',
  loadFailed: (message: string): string => `Failed to load PDF: ${message}`,
  emptyPanel: 'Open a .tex file to preview its PDF',
  stale: 'PDF is out of date with propagated values',
  compile: 'Compile',
  compiling: 'Compiling…',
  compileFailed: 'LaTeX compilation failed',
  hint: 'Double-click the PDF, or Cmd/Ctrl+click, to jump to the source line. The caret follows into the PDF automatically.',
} as const;
