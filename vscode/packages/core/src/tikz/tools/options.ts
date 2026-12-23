// Editing a TikZ option list as text, so that the entries that do not change keep their spelling.
import { groupEnd } from '../tex';

export interface Range {
  from: number;
  to: number;
}

/** The top-level `[...]` groups between `from` and `to`. */
export function optionGroups(source: string, from: number, to: number): Range[] {
  const out: Range[] = [];
  for (let at = from; at < to; at++) {
    const char = source[at];
    if (char === '\\') at++;
    else if (char === '%') {
      const end = source.indexOf('\n', at);
      at = end < 0 ? to : end;
    } else if (char === '{' || char === '(') {
      // Names, coordinates and node texts hold no options of this node.
      const end = char === '{' ? groupEnd(source, at) : source.indexOf(')', at) + 1;
      if (end !== undefined && end > at) at = end - 1;
    } else if (char === '[') {
      const end = groupEnd(source, at);
      if (end === undefined) break;
      out.push({ from: at, to: end });
      at = end - 1;
    }
  }
  return out;
}

/** The entries of a list without its brackets, split at top-level commas. */
export function splitOptions(inner: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let math = false;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const char = inner[i];
    if (char === '\\') i++;
    else if (char === '%') {
      const end = inner.indexOf('\n', i);
      i = end < 0 ? inner.length : end;
    } else if (char === '{' || char === '[' || char === '(') depth++;
    else if (char === '}' || char === ']' || char === ')') depth--;
    else if (char === '$') math = !math;
    else if (char === ',' && depth === 0 && !math) {
      out.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  out.push(inner.slice(start));
  return out;
}

const keyOf = (entry: string): string => {
  const at = entry.indexOf('=');
  return (at < 0 ? entry : entry.slice(0, at)).replace(/%.*$/gm, '').trim().replace(/\s+/g, ' ');
};

/** Whether a value keeps the list intact when written as it is. */
export function balanced(text: string): boolean {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '\\') i++;
    else if (char === '{') depth++;
    else if (char === '}' && --depth < 0) return false;
    else if (char === '%') return false;
  }
  return depth === 0;
}

function written(key: string, value: string): string {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed === 'true') return key;
  const needsBraces = splitOptions(trimmed).length > 1 || /[\]]/.test(trimmed);
  return `${key}=${needsBraces && !trimmed.startsWith('{') ? `{${trimmed}}` : trimmed}`;
}

/** The keys an option list has. */
export function optionKeys(list: string): string[] {
  return splitOptions(list.slice(1, -1)).map(keyOf).filter(Boolean);
}

/**
 * `list` (with its brackets) with each key of `set` given its value and each key of `remove` taken out. A new key
 * goes to the end. An empty value or `true` writes a flag such as `thick`. Returns `[]` when nothing is left.
 */
export function editOptions(
  list: string,
  set: Readonly<Record<string, string>>,
  remove: readonly string[],
): string {
  const removing = new Set(remove);
  const pending = new Map(Object.entries(set).map(([k, v]) => [k.trim().replace(/\s+/g, ' '), v]));
  const entries: string[] = [];
  for (const entry of splitOptions(list.slice(1, -1))) {
    const key = keyOf(entry);
    if (key !== '' && removing.has(key)) continue;
    const value = pending.get(key);
    if (value === undefined) entries.push(entry);
    else {
      const lead = /^\s*/.exec(entry)?.[0] ?? '';
      const tail = /\s*$/.exec(entry)?.[0] ?? '';
      entries.push(`${lead}${written(key, value)}${tail}`);
      pending.delete(key);
    }
  }
  // A list that ends in a comma, usually one entry per line, keeps it and the line break after it.
  let end: string | undefined;
  while (entries.length > 0 && entries[entries.length - 1]!.trim() === '') end = entries.pop();
  if (entries.length === 0) end = undefined;
  const lead = /^\s*\n[ \t]*/.exec(entries[entries.length - 1] ?? '')?.[0];
  for (const [key, value] of pending) {
    const entry = written(key, value);
    entries.push(entries.length === 0 ? entry : `${lead ?? ' '}${entry}`);
  }
  if (end !== undefined && entries.length > 0) entries.push(end);
  const inner = entries.join(',').replace(/^ (?=\S)/, '');
  return `[${inner}]`;
}
