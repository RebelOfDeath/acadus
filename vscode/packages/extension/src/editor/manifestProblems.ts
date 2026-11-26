/** A zero-based range in a text. */
export interface TextRange {
  readonly start: { readonly line: number; readonly character: number };
  readonly end: { readonly line: number; readonly character: number };
}

const FIRST_LINE: TextRange = {
  start: { line: 0, character: 0 },
  end: { line: 0, character: 0 },
};

/**
 * Where a problem of the manifest parser belongs in the text. The messages name the entry in quotes
 * (`Artifact 'acc' missing 'path'`, `Duplicate producer id: 'train'`, `Producer 'x' missing 'script'`), so the
 * first quoted word that is also an `id:` in the file gives the line, and the id itself the columns. A message
 * that names no entry, or one the file does not have, goes to the first line.
 */
export function locateProblem(text: string, message: string): TextRange {
  const lines = text.split('\n');
  for (const match of message.matchAll(/'([A-Za-z0-9_]+)'/g)) {
    const id = match[1] as string;
    const pattern = new RegExp(`\\bid:\\s*["']?(${id})["']?(?=\\s|,|}|$)`);
    for (let line = 0; line < lines.length; line += 1) {
      const found = pattern.exec((lines[line] as string).replace(/\r$/, ''));
      if (!found) continue;
      const start = found.index + found[0].indexOf(id, found[0].indexOf(':'));
      return {
        start: { line, character: start },
        end: { line, character: start + id.length },
      };
    }
  }
  return FIRST_LINE;
}
