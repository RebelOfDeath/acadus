const CSNAME_DEF =
  /\\expandafter\\def\\csname\s+acadus@([A-Za-z0-9_]+)\s*\\endcsname\s*\{([^}]*)\}/g;
const NEWCOMMAND_DEF = /\\(?:newcommand|renewcommand)\s*\{\\acadus([A-Za-z]+)\}\s*\{([^}]*)\}/g;

/** The `id` to `value` entries of generated values text, values still LaTeX-escaped. */
export function parseGeneratedValuesContent(content: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const match of content.matchAll(CSNAME_DEF)) {
    values.set(match[1] as string, match[2] as string);
  }
  for (const match of content.matchAll(NEWCOMMAND_DEF)) {
    const name = match[1] as string;
    const id = name.charAt(0).toLowerCase() + name.slice(1);
    if (!values.has(id)) values.set(id, match[2] as string);
  }
  return values;
}
