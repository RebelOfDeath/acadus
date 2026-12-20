/** The figure comment of the previous line that makes an `\includegraphics` line bound, as core's `bindFigure` checks it. */
export const FIGURE_COMMENT_ON_LINE = /%\s*acadus:figure\s+id=([A-Za-z0-9_]+)/;

/** Whether the line above `lineIndex` binds it already. */
export function isBoundByLineAbove(lines: readonly string[], lineIndex: number): boolean {
  const previous = lines[lineIndex - 1];
  return lineIndex > 0 && previous !== undefined && FIGURE_COMMENT_ON_LINE.test(previous);
}

/** The text of the choices: `<id> (<path>)`, as the Kotlin popup lists them. */
export function figureChoice(artifact: { id: string; path: string }): string {
  return `${artifact.id} (${artifact.path})`;
}
