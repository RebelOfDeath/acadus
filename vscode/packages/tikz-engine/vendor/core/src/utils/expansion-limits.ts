// Acadus: bounds on everything that can repeat without end. TeX stops at its memory limit; in a canvas the same
// input has to end in a diagnostic.

export const EXPANSION_LIMITS = {
  /** Length of one expanded piece of text. */
  textLength: 100_000,
  /** Macro calls replaced in one pass over a piece of text. */
  callsPerPass: 5_000,
  /** Characters that macro expansion may add to one picture. */
  addedPerPicture: 2_000_000,
  /** Macro statements inside macro statements. */
  statementDepth: 32,
  /** `decorate` operations inside `decorate` operations. */
  decorateDepth: 8,
  /** Values of one `\foreach` list, and samples of one plot. */
  listValues: 10_000,
  /** Grid lines in one direction. */
  gridLines: 1_000,
  /** Option keys that one option list may expand to through styles. */
  styleKeys: 2_000
};

let added = 0;
const hits = new Map<string, string>();

export function resetExpansionLimits(): void {
  added = 0;
  hits.clear();
}

export function hitExpansionLimit(code: string, message: string): void {
  if (hits.size < 10) hits.set(message, code);
}

/** Whether the picture may grow by `characters` more. */
export function spendExpansion(characters: number): boolean {
  if (characters > 0) added += characters;
  return added <= EXPANSION_LIMITS.addedPerPicture;
}

export function takeExpansionLimitHits(): Array<{ code: string; message: string }> {
  const taken = [...hits].map(([message, code]) => ({ code, message }));
  hits.clear();
  return taken;
}
