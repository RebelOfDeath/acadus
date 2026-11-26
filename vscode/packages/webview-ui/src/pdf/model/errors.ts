/**
 * pdf.js asks for character maps (`cmaps/`) and the standard 14 font files (`standard_fonts/`) when a
 * document does not embed what it needs. Acadus does not ship them (decision L18), so such a document fails
 * or renders with substitutes. This tells a missing-data error from other render errors.
 */
export function needsExternalData(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /cmap|standard.?font|font ?data|baseUrl.*(cMapUrl|standardFontDataUrl)/i.test(message);
}

/** The text of the message the viewer shows for such a document. */
export const NEEDS_DATA_TEXT =
  'This PDF uses fonts or character maps that are not embedded in it, and Acadus does not include the font data pdf.js needs for them. Text may be missing or wrong. Open it in your system PDF viewer instead.';
