/**
 * Whether the result of a compile is announced with a notification. A compile that failed shows its error card in
 * a visible PDF viewer, and its errors in the Problems panel, so the toast would say the same a third time. A compile that
 * succeeded (also with errors, where the PDF stays on screen and has no card) always gets its message.
 */
export function shouldNotifyFailure(succeeded: boolean, pdfViewerVisible: boolean): boolean {
  return succeeded || !pdfViewerVisible;
}
