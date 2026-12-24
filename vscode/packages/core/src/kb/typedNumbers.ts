/**
 * Numbers typed into one `.tex` file, compared with the values the project tracks. It only reads. A number
 * that equals a tracked value is reported when it is precise enough that the match is no accident. Decimal
 * numbers of a table that match nothing are counted, one entry for each table. Kotlin: `TypedNumbers`.
 */
export interface TypedNumber {
  /** 1-based. */
  readonly line: number;
  /** As typed, with `%` when it is a percentage. */
  readonly number: string;
  /** The artifacts whose displayed value it equals. */
  readonly ids: readonly string[];
}

export interface UntrackedTable {
  /** The line the table starts on. */
  readonly line: number;
  readonly count: number;
  /** The first few of them. */
  readonly first: readonly string[];
}

export interface TypedNumbers {
  readonly typed: readonly TypedNumber[];
  readonly tables: readonly UntrackedTable[];
}

/** How many numbers of a table are named. */
const NAMED = 3;

const VERBATIM = /^(verbatim\*?|Verbatim|lstlisting|minted|comment)$/;
/** Environments whose numbers are layout, drawing coordinates, definitions or references. */
const SKIPPED =
  /^(tikzpicture|axis|pgfpicture|picture|equation\*?|align\*?|gather\*?|multline\*?|eqnarray\*?|displaymath|alignat\*?|flalign\*?|thebibliography|algorithm|algorithmic)$/;
const TABLE = /^(tabular\*?|tabularx|longtable|array)$/;

/** Commands whose first arguments hold no number of the paper, with how many `{...}` they take. */
const ARGUMENTS: Readonly<Record<string, number>> = {
  label: 1,
  url: 1,
  href: 1,
  input: 1,
  include: 1,
  includegraphics: 1,
  bibliography: 1,
  usepackage: 1,
  acadusvalue: 1,
  vspace: 1,
  hspace: 1,
  setlength: 2,
  addtolength: 2,
  setcounter: 2,
  scalebox: 1,
  resizebox: 2,
  rule: 2,
  definecolor: 3,
  color: 1,
  textcolor: 1,
  cellcolor: 1,
  rowcolor: 1,
  multirow: 2,
  multicolumn: 2,
  linespread: 1,
  fontsize: 2,
  pgfmathsetmacro: 2,
};
/** Arguments that a `\begin{...}` takes, all of them sizes or column types. */
const BEGIN_ARGUMENTS: Readonly<Record<string, number>> = {
  tabular: 1,
  'tabular*': 2,
  tabularx: 2,
  longtable: 1,
  array: 1,
  minipage: 1,
  subfigure: 1,
  subtable: 1,
  wrapfigure: 2,
  wraptable: 2,
  column: 1,
};

/** A line without its comment. */
function uncommented(line: string): string {
  return line.replace(/(^|[^\\])((?:\\\\)*)%.*$/, '$1$2');
}

/** The index after the group that opens at `at`, or `at` when none does. */
function skipGroup(text: string, at: number, open: string, close: string): number {
  let i = at;
  while (text[i] === ' ') i++;
  if (text[i] !== open) return at;
  let depth = 0;
  for (; i < text.length; i++) {
    if (text[i - 1] === '\\') continue;
    if (text[i] === open) depth++;
    else if (text[i] === close && --depth === 0) return i + 1;
  }
  return text.length;
}

/** The line with the arguments that hold sizes, keys and references taken out. */
function withoutArguments(line: string): string {
  const command = /\\(begin\{([A-Za-z*]+)\}|([A-Za-z]+)\*?)/g;
  let result = '';
  let done = 0;
  for (let match = command.exec(line); match !== null; match = command.exec(line)) {
    const environment = match[2];
    const name = match[3] ?? '';
    const reference = /ref$|^cite|cite[tp]?$/.test(name);
    const count =
      environment !== undefined ? BEGIN_ARGUMENTS[environment] : reference ? 1 : ARGUMENTS[name];
    if (count === undefined) continue;
    let end = match.index + match[0].length;
    for (let taken = 0; taken < count;) {
      const options = skipGroup(line, skipGroup(line, end, '[', ']'), '(', ')');
      const next = skipGroup(line, options, '{', '}');
      if (next === options) break;
      end = next;
      taken++;
    }
    end = skipGroup(line, end, '[', ']');
    result += `${line.slice(done, match.index)} `;
    done = end;
    command.lastIndex = end;
  }
  return result + line.slice(done);
}

/** A displayed value that is a plain number, possibly a percentage. */
function numberOf(shown: string): { digits: string; percent: boolean } | undefined {
  const text = shown.replace(/\\[,%]|[$\s{}]/g, (m) => (m === '\\%' ? '%' : ''));
  const match = /^(-?\d+(?:\.\d+)?)(%?)$/.exec(text);
  return match ? { digits: match[1] as string, percent: match[2] === '%' } : undefined;
}

/** Whether a number is precise enough that equalling a tracked value is no accident. */
function precise(digits: string, percent: boolean): boolean {
  const [whole = '', decimals = ''] = digits.replace('-', '').split('.');
  if (percent) return decimals.length >= 1;
  return (whole === '0' ? decimals.replace(/^0+/, '') : decimals).length >= 2;
}

/** Whether the text before and after a number shows that it is no result. */
function excluded(before: string, after: string, math: boolean): boolean {
  // Part of a name, a version, a date or a longer number.
  if (/[A-Za-z_.]$|\d[,-]$|[A-Za-z]-$/.test(before) || /^\.\d/.test(after)) return true;
  if (
    /\b(version|Version|release|Python|PyTorch|TensorFlow|CUDA|NumPy|Section|Sec\.|Table|Figure|Fig\.|Chapter|Appendix|Equation|Eq\.)[\s~]*$/.test(
      before,
    )
  ) {
    return true;
  }
  // A size.
  if (
    /^(pt|cm|mm|in|em|ex|bp|pc|px)\b|^\s+(pt|cm|mm)\b|^\s*\\(textwidth|linewidth|columnwidth|textheight|paperwidth|paperheight|baselineskip|hsize)\b/.test(
      after,
    )
  ) {
    return true;
  }
  // A definition or a bound in math.
  return (
    math && /(=|<|>|\\leq?|\\geq?|\\in|\\sim|\\gets|\\leftarrow)\s*(\\?[[({]\s*)*-?$/.test(before)
  );
}

export function typedNumbers(
  text: string,
  values: readonly { readonly id: string; readonly shown: string }[],
): TypedNumbers {
  const tracked = values.flatMap((v) => {
    const number = numberOf(v.shown);
    return number ? [{ id: v.id, ...number }] : [];
  });
  const typed: TypedNumber[] = [];
  const tables: UntrackedTable[] = [];
  const lines = text.split('\n');
  const seen = new Set<string>();
  let preamble = lines.some((line) => uncommented(line).includes('\\begin{document}'));
  let verbatim: string | undefined;
  let skipped: string[] = [];
  let display = false;
  let conditional = false;
  let table: { line: number; depth: number; numbers: string[] } | undefined;

  for (const [index, raw] of lines.entries()) {
    if (verbatim !== undefined) {
      if (raw.includes(`\\end{${verbatim}}`)) verbatim = undefined;
      continue;
    }
    let line = uncommented(raw).replace(/\\verb\*?([^A-Za-z*\s]).*?\1/g, ' ');
    if (conditional) {
      conditional = !line.includes('\\fi');
      continue;
    }
    if (line.includes('\\iffalse')) {
      conditional = !line.includes('\\fi');
      continue;
    }
    if (preamble) {
      preamble = !line.includes('\\begin{document}');
      continue;
    }
    if (line.includes('\\end{document}')) break;
    // The checklist of a venue is not part of the paper's results.
    if (/\\(?:section|chapter)\*?\{[^}]*Checklist/.test(line)) break;
    if (/\\(?:(?:re)?newcommand|def|DeclareMathOperator)\b/.test(line)) continue;
    for (const [, kind, name = ''] of line.matchAll(/\\(begin|end)\{([A-Za-z*]+)\}/g)) {
      if (kind === 'begin' && VERBATIM.test(name) && !line.includes(`\\end{${name}}`)) {
        verbatim = name;
      } else if (SKIPPED.test(name)) {
        if (kind === 'begin') skipped.push(name);
        else skipped = skipped.filter((_, i) => i !== skipped.lastIndexOf(name));
      } else if (TABLE.test(name) && kind === 'begin') {
        if (table === undefined) table = { line: index + 1, depth: 1, numbers: [] };
        else table.depth++;
      }
    }
    if (verbatim !== undefined) continue;
    const opened = display || line.includes('\\[');
    if (opened) {
      display = !line.includes('\\]');
      line = line.replace(/\\\[.*?(\\\]|$)|^.*?\\\]/g, ' ');
      if (display && !raw.includes('\\[')) line = '';
    }
    if (skipped.length === 0) {
      const body = withoutArguments(line).replace(/\$\$.*?\$\$/g, ' ');
      for (const match of body.matchAll(/-?\d+\.\d+/g)) {
        let digits = match[0];
        let start = match.index;
        let before = body.slice(0, start);
        // `3--4` is a range, not a negative number.
        if (digits.startsWith('-') && /[\d-]$/.test(before)) {
          digits = digits.slice(1);
          start += 1;
          before = body.slice(0, start);
        }
        const after = body.slice(start + digits.length);
        const math =
          (before.match(/(?<!\\)\$/g)?.length ?? 0) % 2 === 1 || /\\\((?!.*\\\))/.test(before);
        if (excluded(before, after, math)) continue;
        const percent = /^\s*(\\[,;]\s*)?\\%/.test(after);
        const shown = percent ? `${digits}%` : digits;
        const equal = tracked.filter((v) => v.digits === digits);
        if (equal.length === 0) {
          table?.numbers.push(shown);
          continue;
        }
        if (!precise(digits, percent || equal.some((v) => v.percent))) continue;
        const key = `${index} ${shown}`;
        if (seen.has(key)) continue;
        seen.add(key);
        typed.push({ line: index + 1, number: shown, ids: equal.map((v) => v.id) });
      }
    }
    for (const [, name = ''] of line.matchAll(/\\end\{([A-Za-z*]+)\}/g)) {
      if (table === undefined || !TABLE.test(name) || --table.depth > 0) continue;
      if (tracked.length > 0 && table.numbers.length > 0) {
        tables.push({
          line: table.line,
          count: table.numbers.length,
          first: table.numbers.slice(0, NAMED),
        });
      }
      table = undefined;
    }
  }
  return { typed, tables };
}
