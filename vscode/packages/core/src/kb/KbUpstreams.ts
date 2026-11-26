/** One `[[upstreams]]` entry of an `acadus-kb.toml`: a hosted knowledge base (`url`) or a local folder (`path`). Kotlin: `KbUpstream`. */
export interface KbUpstream {
  readonly name: string;
  readonly url?: string | undefined;
  readonly path?: string | undefined;
  readonly tokenEnv?: string | undefined;
}

/** What an entry points at, for display. */
export function upstreamSource(upstream: KbUpstream): string {
  return upstream.url ?? upstream.path ?? '';
}

/** acadus-kb's rule for a layer name: it names a folder and a SQL schema. */
const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const RESERVED: ReadonlySet<string> = new Set(['local', 'all']);

// A trailing `\r` (a CRLF file split on `\n`) is stripped before a line is matched.
const ARRAY_HEADER = /^\s*\[\[\s*upstreams\s*\]\]\s*(#.*)?$/;
const ANY_HEADER = /^\s*\[\[?\s*[A-Za-z0-9_."' -]+\s*\]\]?\s*(#.*)?$/;
const STRING_VALUE =
  /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(#.*)?$/;

function bare(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

interface Block {
  /** Index of the header line. */
  start: number;
  /** Index after the last line of the table (exclusive). */
  end: number;
  lines: string[];
}

/**
 * The `[[upstreams]]` tables: from the header line to the last line of its values. Blank lines and
 * comments just before the next header (or the end of the file) are not part of the table: a comment
 * there describes what follows.
 */
function blocks(lines: readonly string[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    if (ARRAY_HEADER.test(bare(lines[i] ?? ''))) {
      let j = i + 1;
      while (j < lines.length && !ANY_HEADER.test(bare(lines[j] ?? ''))) j++;
      let end = j;
      while (end - 1 > i) {
        const previous = lines[end - 1] ?? '';
        if (previous.trim() === '' || previous.trimStart().startsWith('#')) end--;
        else break;
      }
      out.push({ start: i, end, lines: lines.slice(i, end) });
      i = j;
    } else i++;
  }
  return out;
}

function unescape(value: string): string {
  return value.replaceAll('\\"', '"').replaceAll('\\\\', '\\');
}

function quote(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

function valuesOf(block: Block): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of block.lines.slice(1)) {
    const match = STRING_VALUE.exec(bare(line));
    if (!match) continue;
    const key = match[1] ?? '';
    const value = match[2] !== undefined ? unescape(match[2]) : (match[3] ?? '');
    out.set(key, value);
  }
  return out;
}

function nonBlank(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === '' ? undefined : value;
}

/**
 * Reads and edits the `[[upstreams]]` tables of an `acadus-kb.toml` as text. acadus-kb has no command that
 * adds a subscription (`acadus-kb upstreams` only lists them), so the plugin edits the file itself, and
 * edits as little as possible: an entry is appended or its lines removed, and every comment and other line
 * stays as the user wrote it. The caller checks the result with `acadus-kb upstreams`, which parses the
 * whole file the way every other command does, and restores the original text if acadus-kb rejects it.
 * Kotlin: `KbUpstreams`. The output matches the Kotlin output byte for byte for the same input.
 */
export const KbUpstreams = {
  isValidName(name: string): boolean {
    return NAME.test(name) && !RESERVED.has(name);
  },

  /** The entries of `toml`, in file order. Entries it cannot read as plain string values are skipped. */
  parse(toml: string): KbUpstream[] {
    const out: KbUpstream[] = [];
    for (const block of blocks(toml.split('\n'))) {
      const values = valuesOf(block);
      const name = values.get('name');
      if (name === undefined) continue;
      out.push({
        name,
        url: nonBlank(values.get('url')),
        path: nonBlank(values.get('path')),
        tokenEnv: nonBlank(values.get('token_env')),
      });
    }
    return out;
  },

  /** `toml` with `upstream` appended as a new `[[upstreams]]` table. */
  add(toml: string, upstream: KbUpstream): string {
    if (!KbUpstreams.isValidName(upstream.name)) {
      throw new Error(`'${upstream.name}' is not a valid upstream name`);
    }
    let body = '[[upstreams]]\n';
    body += `name = ${quote(upstream.name)}\n`;
    if (upstream.url !== undefined) body += `url = ${quote(upstream.url)}\n`;
    if (upstream.path !== undefined) body += `path = ${quote(upstream.path)}\n`;
    if (upstream.tokenEnv !== undefined) body += `token_env = ${quote(upstream.tokenEnv)}\n`;
    let head: string;
    if (toml.length === 0) head = '';
    else if (toml.endsWith('\n\n')) head = toml;
    else if (toml.endsWith('\n')) head = `${toml}\n`;
    else head = `${toml}\n\n`;
    return head + body;
  },

  /** `toml` without the `[[upstreams]]` table named `name`; unchanged when there is none. */
  remove(toml: string, name: string): string {
    const lines = toml.split('\n');
    const block = blocks(lines).find((b) => valuesOf(b).get('name') === name);
    if (!block) return toml;
    const before = lines.slice(0, block.start);
    const after = lines.slice(block.end);
    let result: string[];
    if (after.every((line) => line.trim() === '')) {
      // Removed from the end of the file: it still ends with one newline.
      while (before.length > 0 && (before[before.length - 1] ?? '').trim() === '') before.pop();
      result = before.length === 0 ? before : [...before, ''];
    } else {
      // Comments above the next table are its own, and one blank line stays between the neighbours.
      if (
        before.length > 0 &&
        (before[before.length - 1] ?? '').trim() === '' &&
        (after[0] ?? '').trim() === ''
      ) {
        before.pop();
      }
      result = [...before, ...after];
    }
    return result.join('\n');
  },

  /** A valid layer name for the hosted knowledge base `slug` that is not in `taken`. */
  nameFor(slug: string, taken: ReadonlySet<string>): string {
    let base = slug
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/^[-_]+|[-_]+$/g, '')
      .slice(0, 36);
    if (base === '') base = 'kb';
    if (!KbUpstreams.isValidName(base)) base = `kb-${base}`;
    if (!taken.has(base)) return base;
    for (let n = 2; n <= 999; n++) {
      const candidate = `${base}-${n}`;
      if (!taken.has(candidate)) return candidate;
    }
    throw new Error('No free upstream name');
  },
} as const;
