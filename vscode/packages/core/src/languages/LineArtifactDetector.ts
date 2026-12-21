import type { ArtifactCandidate, ArtifactCandidateKind } from '../python/rules';
import type { ScriptLanguage } from './scriptLanguages';

/**
 * Finds the calls that write a figure or a value file in an R, Julia, MATLAB/Octave or Stata script, one line at a
 * time. The table of calls is in `notes/oss/LANGUAGES.md` ("Finding outputs in a script"); the same rules and the same
 * test cases (`test/fixtures/language-detection/cases.json`) are in the Kotlin plugin. Nothing is run or parsed
 * beyond the line: a call that continues on the next line is read as far as the line goes, and a path that is not
 * a single string literal (`paste0(...)`, a variable, a Stata macro) is not detected.
 */

const FIGURE_EXTENSIONS: ReadonlySet<string> = new Set(['pdf', 'png', 'svg', 'jpg', 'jpeg', 'eps']);
const VALUE_EXTENSIONS: ReadonlySet<string> = new Set(['json', 'csv', 'tsv', 'txt', 'tex']);

function kindOfPath(path: string): ArtifactCandidateKind | null {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  if (FIGURE_EXTENSIONS.has(ext)) return 'figure';
  if (VALUE_EXTENSIONS.has(ext)) return 'value';
  return null;
}

function candidateOf(
  path: string,
  line: number,
  startColumn: number,
  endColumn: number,
): ArtifactCandidate | null {
  const kind = kindOfPath(path);
  if (kind === null) return null;
  const name = path.slice(path.lastIndexOf('/') + 1);
  const stem = name.slice(0, name.lastIndexOf('.'));
  return {
    kind,
    path,
    suggestedId: kind === 'figure' ? `fig_${stem}` : stem,
    line: line + 1,
    range: {
      start: { line, character: startColumn },
      end: { line, character: endColumn },
    },
  };
}

// ---------------------------------------------------------------------------------------------- comments

/** Whether a `'` at `index` starts a MATLAB string (else it is the transpose operator). */
function matlabQuoteStartsString(code: string, index: number): boolean {
  let at = index - 1;
  while (at >= 0 && (code[at] === ' ' || code[at] === '\t')) at--;
  if (at < 0) return true;
  return !/[A-Za-z0-9_)\]}.']/.test(code[at]!);
}

/**
 * The line without its comment. Strings are kept as written, and a comment marker inside a string does not start a
 * comment. `#` for R and Julia; `%` for MATLAB and Octave; for Stata a line that starts with `*` and `//` anywhere
 * outside a string.
 */
export function stripComment(line: string, language: ScriptLanguage): string {
  if (language === 'stata' && line.trimStart().startsWith('*')) return '';
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote !== null) {
      if (language === 'matlab' && quote === "'") {
        if (ch === "'") {
          if (line[i + 1] === "'") i++;
          else quote = null;
        }
      } else if (ch === '\\' && language !== 'stata' && language !== 'matlab') {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"') quote = '"';
    else if (ch === "'" && language !== 'stata') {
      if (language !== 'matlab' || matlabQuoteStartsString(line, i)) quote = "'";
    } else if (language === 'stata') {
      if (ch === '/' && line[i + 1] === '/') return line.slice(0, i);
    } else if (language === 'matlab' ? ch === '%' : ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

// ---------------------------------------------------------------------------------- calls with arguments

interface Argument {
  text: string;
  /** Column of the first character of `text` in the line. */
  start: number;
}

/** The top-level arguments of the call whose `(` is just before `from`, as far as the line goes. */
function argumentsFrom(code: string, from: number, language: ScriptLanguage): Argument[] {
  const matlab = language === 'matlab';
  const args: Argument[] = [];
  let depth = 0;
  let quote: string | null = null;
  let begin = from;
  const push = (end: number): void => {
    const raw = code.slice(begin, end);
    const lead = raw.length - raw.trimStart().length;
    args.push({ text: raw.trim(), start: begin + lead });
  };
  for (let i = from; i < code.length; i++) {
    const ch = code[i]!;
    if (quote !== null) {
      if (ch === '\\' && !matlab) i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || (ch === "'" && (!matlab || matlabQuoteStartsString(code, i)))) quote = ch;
    else if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) {
        push(i);
        return args.filter((a) => a.text !== '' || args.length > 1);
      }
      depth--;
    } else if (ch === ',' && depth === 0) {
      push(i);
      begin = i + 1;
    }
  }
  push(code.length);
  return args.filter((a) => a.text !== '' || args.length > 1);
}

/** The text of an argument that is exactly one string literal, with `keyword =` allowed in front when given. */
function literalOf(arg: Argument | undefined, keyword: string | undefined): string | null {
  if (arg === undefined) return null;
  const text =
    keyword === undefined
      ? arg.text
      : arg.text.replace(new RegExp(`^${keyword}\\s*=\\s*(?=["'])`), '');
  const match = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')$/.exec(text);
  if (match === null) return null;
  return match[1] ?? match[2] ?? '';
}

interface CallRule {
  /** The callee, as a regular expression source. */
  names: string;
  /** Qualifier written in front of the callee that the rule accepts (`pkg::` in R). */
  qualifier?: string;
  /** Argument positions tried in order; the first that is a string literal is the path. */
  slots: readonly number[];
  /** `keyword =` accepted in front of the literal in the first slot (`ggsave(filename = "p")`). */
  keyword?: string;
  /** The literal the argument at `slot` must be (`open("p", "w")`). */
  mode?: { slot: number; value: string };
}

const R_QUALIFIER = '(?:[A-Za-z][A-Za-z0-9.]*::)?';

const RULES: Record<'r' | 'julia' | 'matlab', readonly CallRule[]> = {
  r: [
    { names: 'ggsave', slots: [0], keyword: 'filename' },
    { names: 'pdf|png|svg', slots: [0] },
    { names: 'write\\.csv|write_csv|write_json|writeLines', slots: [1] },
  ].map((rule) => ({ ...rule, qualifier: R_QUALIFIER })),
  julia: [
    { names: 'savefig', slots: [0, 1] },
    { names: 'save', slots: [0] },
    { names: 'CSV\\.write|JSON\\.print|JSON3\\.write', slots: [0] },
    { names: 'open', slots: [0], mode: { slot: 1, value: 'w' } },
  ],
  matlab: [
    { names: 'saveas|exportgraphics|writetable|writematrix', slots: [1] },
    { names: 'print', slots: [0, 1] },
    { names: 'fopen', slots: [0], mode: { slot: 1, value: 'w' } },
  ],
};

function detectCalls(
  code: string,
  lineNumber: number,
  rules: readonly CallRule[],
  language: ScriptLanguage,
): ArtifactCandidate[] {
  const found: { column: number; candidate: ArtifactCandidate }[] = [];
  for (const rule of rules) {
    const pattern = new RegExp(
      `(?<![A-Za-z0-9_.$@])${rule.qualifier ?? ''}(?:${rule.names})\\s*\\(`,
      'g',
    );
    for (const match of code.matchAll(pattern)) {
      const args = argumentsFrom(code, match.index + match[0].length, language);
      if (rule.mode !== undefined && literalOf(args[rule.mode.slot], undefined) !== rule.mode.value)
        continue;
      for (const slot of rule.slots) {
        const arg = args[slot];
        const path = literalOf(arg, slot === rule.slots[0] ? rule.keyword : undefined);
        if (path === null || arg === undefined) continue;
        const candidate = candidateOf(path, lineNumber, match.index, arg.start + arg.text.length);
        if (candidate !== null) found.push({ column: match.index, candidate });
        break;
      }
    }
  }
  return found.sort((a, b) => a.column - b.column).map((f) => f.candidate);
}

// ------------------------------------------------------------------------------------------------ Stata

const STATA_USING = String.raw`(?:[^"]*?\s)?using\s+"([^"]*)"`;
const STATA_PATTERNS: readonly RegExp[] = [
  /(?<![\w])graph\s+export\s+(?:"([^"]*)"|([^\s,"]+))/g,
  new RegExp(String.raw`(?<![\w])export\s+delimited\s+${STATA_USING}`, 'g'),
  new RegExp(String.raw`(?<![\w])outsheet\s+${STATA_USING}`, 'g'),
  new RegExp(String.raw`(?<![\w])esttab\s+${STATA_USING}`, 'g'),
  /(?<![\w])putexcel\s+set\s+"([^"]*)"/g,
];

function detectStata(code: string, lineNumber: number): ArtifactCandidate[] {
  const found: { column: number; candidate: ArtifactCandidate }[] = [];
  for (const pattern of STATA_PATTERNS) {
    for (const match of code.matchAll(pattern)) {
      const path = match[1] ?? match[2];
      // A macro (`$out`, `` `dir' ``) is expanded when the do file runs, so the path is not a literal.
      if (path === undefined || /[$`]/.test(path)) continue;
      const candidate = candidateOf(path, lineNumber, match.index, match.index + match[0].length);
      if (candidate !== null) found.push({ column: match.index, candidate });
    }
  }
  return found.sort((a, b) => a.column - b.column).map((f) => f.candidate);
}

/** Every artifact-writing call of `source`, in document order. */
export function detectScriptArtifacts(
  language: ScriptLanguage,
  source: string,
): ArtifactCandidate[] {
  const out: ArtifactCandidate[] = [];
  source.split(/\r\n|\r|\n/).forEach((line, index) => {
    const code = stripComment(line, language);
    if (code.trim() === '') return;
    if (language === 'stata') out.push(...detectStata(code, index));
    else out.push(...detectCalls(code, index, RULES[language], language));
  });
  return out;
}
