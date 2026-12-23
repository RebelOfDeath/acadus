/** Small text edits and readings of TikZ source that the engine has no action for. */

/** The end (exclusive) of the bracket group that opens at `from`, skipping braces and nested brackets. */
function closingBracket(source: string, from: number): number | undefined {
  let depth = 0;
  let braces = 0;
  for (let i = from; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') i++;
    else if (c === '%') {
      const eol = source.indexOf('\n', i);
      i = eol < 0 ? source.length : eol;
    } else if (c === '{') braces++;
    else if (c === '}') braces--;
    else if (braces === 0 && c === '[') depth++;
    else if (braces === 0 && c === ']' && --depth === 0) return i + 1;
  }
  return undefined;
}

/**
 * Adds `name/.style={...}` entries to the options of the picture that starts at `figureFrom`, leaving out those the
 * context or the document already defines.
 */
export function addPictureStyles(
  source: string,
  figureFrom: number,
  styles: Readonly<Record<string, string>>,
  context = '',
): string {
  const known = `${context}\n${source}`;
  const missing = Object.entries(styles).filter(([name]) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return !new RegExp(`(^|[\\[{,\\s])${escaped}\\s*/\\.(style|append style)\\b`).test(known);
  });
  if (missing.length === 0) return source;
  const head = /\\begin\s*\{tikzpicture\}/g;
  head.lastIndex = figureFrom;
  const match = head.exec(source);
  if (!match) return source;
  const entries = missing.map(([name, value]) => `${name}/.style={${value}}`);
  let at = head.lastIndex;
  while (/\s/.test(source[at] ?? '')) at++;
  if (source[at] !== '[') {
    return `${source.slice(0, head.lastIndex)}[${entries.join(', ')}]${source.slice(head.lastIndex)}`;
  }
  const end = closingBracket(source, at);
  if (end === undefined) return source;
  const inner = source.slice(at + 1, end - 1);
  const multiline = inner.includes('\n');
  const trimmed = inner.replace(/\s+$/, '');
  const tail = inner.slice(trimmed.length);
  const joint = trimmed === '' || trimmed.endsWith(',') ? '' : ',';
  const added = entries.join(multiline ? ',\n  ' : ', ');
  const next = `${trimmed}${joint}${trimmed === '' ? '' : multiline ? '\n  ' : ' '}${added}${tail}`;
  return `${source.slice(0, at + 1)}${next}${source.slice(end - 1)}`;
}

/** Names of the TikZ libraries the text loads. */
export function loadedLibraries(text: string): Set<string> {
  const out = new Set<string>();
  const uncommented = text.replace(/(^|[^\\])%.*$/gm, '$1');
  for (const match of uncommented.matchAll(/\\usetikzlibrary\s*\{([^}]*)\}/g)) {
    for (const name of match[1]!.split(',')) if (name.trim()) out.add(name.trim());
  }
  return out;
}

export function missingLibraries(required: readonly string[], text: string): string[] {
  const loaded = loadedLibraries(text);
  return required.filter((name) => !loaded.has(name));
}

export function freeName(taken: ReadonlySet<string>, base: string): string {
  let n = 1;
  while (taken.has(`${base}${n}`)) n++;
  return `${base}${n}`;
}

/**
 * Writes a name on the node statement that starts at `from`, after its command and options. Returns undefined when
 * the statement is not a plain `\node`.
 */
export function addNodeName(source: string, from: number, name: string): string | undefined {
  const match = /^\\node\b/.exec(source.slice(from));
  if (!match) return undefined;
  let at = from + match[0].length;
  const space = () => {
    while (/\s/.test(source[at] ?? '')) at++;
  };
  space();
  if (source[at] === '[') {
    const end = closingBracket(source, at);
    if (end === undefined) return undefined;
    at = end;
  } else at = from + match[0].length;
  return `${source.slice(0, at)} (${name})${source.slice(at)}`;
}

export const lineAt = (source: string, line: number): { from: number; to: number } => {
  const lines = source.split('\n');
  const index = Math.max(0, Math.min(line - 1, lines.length - 1));
  const from = lines.slice(0, index).reduce((n, l) => n + l.length + 1, 0);
  return { from, to: from + lines[index]!.length };
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What the text defines a style as, without spaces, or undefined when it does not define it. The last one wins. */
export function styleDefinition(text: string, name: string): string | undefined {
  const uncommented = text.replace(/(^|[^\\])%.*$/gm, '$1');
  const head = new RegExp(`(?:^|[\\[{,\\s])${escapeRegExp(name)}\\s*/\\.style\\s*=\\s*`, 'g');
  let found: string | undefined;
  for (const match of uncommented.matchAll(head)) {
    const from = match.index + match[0].length;
    let depth = 0;
    let at = from;
    for (; at < uncommented.length; at++) {
      const c = uncommented[at];
      if (c === '{') depth++;
      else if (depth === 0 && (c === ',' || c === ']' || c === '}')) break;
      else if (c === '}') depth--;
    }
    const value = uncommented.slice(from, at).trim();
    found = (value.startsWith('{') ? value.slice(1, -1) : value).replace(/\s+/g, '');
  }
  return found;
}

/**
 * A snippet must look as its author drew it. A style name the document already uses for something else gets a number
 * in the snippet; a definition that is the same is shared.
 */
export function renameClashingStyles(
  statements: string,
  styles: Readonly<Record<string, string>>,
  known: string,
): { statements: string; styles: Record<string, string> } {
  const out: Record<string, string> = {};
  let text = statements;
  for (const [name, value] of Object.entries(styles)) {
    const wanted = value.replace(/\s+/g, '');
    let next = name;
    for (let n = 2; ; n++) {
      const defined = styleDefinition(known, next);
      if (defined === undefined || defined === wanted) break;
      next = `${name}${n}`;
    }
    out[next] = value;
    if (next !== name) {
      // Only where it stands as an option of its own: after `[` or `,` and before `,` or `]`.
      const use = new RegExp(`([\\[,]\\s*)${escapeRegExp(name)}(?=\\s*[,\\]])`, 'g');
      text = text.replace(use, `$1${next}`);
    }
  }
  return { statements: text, styles: out };
}
