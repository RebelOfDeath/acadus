/**
 * The artifact id that a line of a manuscript binds: `% acadus:figure id=<id>` or `\acadusvalue{<id>}`,
 * matched on that one line as the Kotlin actions do. `undefined` for a line with no binding.
 */
const FIGURE_COMMENT = /%\s*acadus:figure\s+id=([A-Za-z0-9_]+)/;
const VALUE_MACRO = /\\acadusvalue\s*\{([A-Za-z0-9_]+)\}/;

export function bindingIdOnLine(line: string): string | undefined {
  return FIGURE_COMMENT.exec(line)?.[1] ?? VALUE_MACRO.exec(line)?.[1];
}
