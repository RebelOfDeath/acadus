/** LaTeX text as styled runs, for surfaces that are not TeX: the PowerPoint file and the text of the page. */
import {
  ACCENTS,
  BASE_COLORS,
  GREEK,
  MATH_ACCENTS,
  MATH_FUNCTIONS,
  MATH_OPERATORS,
  MATH_SYMBOLS,
  TEXT_SYMBOLS,
} from './symbols';
import {
  argument,
  type Command,
  commentEnd,
  controlEnd,
  groupEnd,
  isSpace,
  skipSpace,
  stripComments,
  VERB_COMMANDS,
  verbEnd,
} from './tex';

export type TextSize =
  | 'tiny'
  | 'scriptsize'
  | 'footnotesize'
  | 'small'
  | 'normalsize'
  | 'large'
  | 'Large'
  | 'LARGE'
  | 'huge'
  | 'Huge';

/** A property that is absent has the value of the surrounding text. */
export interface TextRun {
  /** Plain text. `\n` is a line break, U+2029 the start of a new paragraph. */
  text: string;
  bold?: boolean;
  italic?: boolean;
  monospace?: boolean;
  smallCaps?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** `#rrggbb`. */
  color?: string;
  /** The color as the source names it, when only the theme knows it: `alert`, `structure`, or a color name. */
  colorName?: string;
  /** Named size, and a size in points when the source gives one. */
  size?: TextSize;
  sizePt?: number;
  vertical?: 'super' | 'sub';
  link?: string;
  /** The id, when the text is a generated value. */
  value?: string;
  /** Text of a formula. */
  math?: boolean;
  /** Whether it is the number of the slide, which PowerPoint then keeps right. */
  slideNumber?: boolean;
  /** Where the run comes from in the LaTeX text it was read from. */
  from: number;
  to: number;
}

export interface UnsupportedText {
  from: number;
  to: number;
  latex: string;
  /** A short plain sentence. */
  reason: string;
}

export interface InlineText {
  runs: TextRun[];
  /** What the runs leave out or show only roughly. Empty when they say everything. */
  unsupported: UnsupportedText[];
  align?: 'left' | 'center' | 'right';
}

export interface TextMacro {
  args: number;
  /** Default of an optional first argument. */
  optional?: string;
  body: string;
}

export interface InlineOptions {
  /** Colors the document defines, as `#rrggbb`. */
  colors?: ReadonlyMap<string, string>;
  /** Macros the document defines. */
  macros?: ReadonlyMap<string, TextMacro>;
}

/** Whether `inlineRuns` knows a command, so that a paragraph with it is text. */
export function isTextCommand(name: string): boolean {
  return KNOWN.has(name);
}

type Style = Omit<TextRun, 'text' | 'from' | 'to'>;

const SIZES: Readonly<Record<TextSize, readonly [number, number, number]>> = {
  tiny: [5, 6, 6],
  scriptsize: [7, 8, 8],
  footnotesize: [8, 9, 10],
  small: [9, 10, 10.95],
  normalsize: [10, 10.95, 12],
  large: [12, 12, 14.4],
  Large: [14.4, 14.4, 17.28],
  LARGE: [17.28, 17.28, 20.74],
  huge: [20.74, 20.74, 24.88],
  Huge: [24.88, 24.88, 24.88],
};

/** A named size in points, for a document of the class size 10, 11 (Beamer's default) or 12. */
export function textSizePt(size: TextSize, classSize = 11): number {
  return SIZES[size][classSize <= 10 ? 0 : classSize >= 12 ? 2 : 1];
}

const WRAPPERS: Readonly<Record<string, Style>> = {
  textbf: { bold: true },
  textmd: { bold: false },
  textit: { italic: true },
  textsl: { italic: true },
  textup: { italic: false },
  emph: { italic: true },
  texttt: { monospace: true },
  textrm: { monospace: false },
  textsf: { monospace: false },
  textsc: { smallCaps: true },
  textnormal: { bold: false, italic: false, monospace: false },
  underline: { underline: true },
  uline: { underline: true },
  sout: { strike: true },
  alert: { colorName: 'alert' },
  structure: { colorName: 'structure' },
  textsuperscript: { vertical: 'super' },
  textsubscript: { vertical: 'sub' },
  mbox: {},
  hbox: {},
  text: {},
  textquote: {},
};

const DECLARATIONS: Readonly<Record<string, Style>> = {
  bfseries: { bold: true },
  bf: { bold: true },
  mdseries: { bold: false },
  itshape: { italic: true },
  it: { italic: true },
  em: { italic: true },
  slshape: { italic: true },
  upshape: { italic: false },
  ttfamily: { monospace: true },
  tt: { monospace: true },
  rmfamily: { monospace: false },
  sffamily: { monospace: false },
  scshape: { smallCaps: true },
  normalfont: { bold: false, italic: false, monospace: false, smallCaps: false },
};

/** Commands that only place text, with the number of their arguments in braces. */
const LAYOUT: Readonly<Record<string, number>> = {
  noindent: 0,
  indent: 0,
  strut: 0,
  null: 0,
  relax: 0,
  protect: 0,
  leavevmode: 0,
  hfill: 0,
  vfill: 0,
  hfil: 0,
  vfil: 0,
  smallskip: 0,
  medskip: 0,
  bigskip: 0,
  justifying: 0,
  selectfont: 0,
  allowbreak: 0,
  nolinebreak: 0,
  linebreak: 0,
  pagebreak: 0,
  sloppy: 0,
  hspace: 1,
  vspace: 1,
  vskip: 0,
  label: 1,
  phantom: 1,
  hypertarget: 1,
  pause: 0,
};

/** Commands around text that shows on some steps only. The text is kept. */
const OVERLAYS: ReadonlySet<string> = new Set([
  'only',
  'uncover',
  'visible',
  'onslide',
  'invisible',
]);

const REASONS: Readonly<Record<string, string>> = {
  includegraphics: 'A picture inside the text.',
  footnote: 'A footnote.',
  footnotemark: 'A footnote.',
  usebeamerfont: 'A font of the theme, which only TeX knows.',
  usebeamercolor: 'A colour of the theme, which only TeX knows.',
  usebeamertemplate: 'A part of the theme, which only TeX knows.',
  cite: 'A citation, whose text only TeX knows.',
  parencite: 'A citation, whose text only TeX knows.',
  textcite: 'A citation, whose text only TeX knows.',
  autocite: 'A citation, whose text only TeX knows.',
  footcite: 'A citation, whose text only TeX knows.',
  citep: 'A citation, whose text only TeX knows.',
  citet: 'A citation, whose text only TeX knows.',
  ref: 'A reference, whose number only TeX knows.',
  eqref: 'A reference, whose number only TeX knows.',
  cref: 'A reference, whose number only TeX knows.',
  Cref: 'A reference, whose number only TeX knows.',
  pageref: 'A reference, whose number only TeX knows.',
  frac: 'A fraction.',
  dfrac: 'A fraction.',
  tfrac: 'A fraction.',
  sqrt: 'A root.',
  binom: 'A binomial coefficient.',
  begin: 'An environment inside the text.',
};

const KNOWN: ReadonlySet<string> = new Set([
  ...Object.keys(WRAPPERS),
  ...Object.keys(DECLARATIONS),
  ...Object.keys(SIZES),
  ...Object.keys(LAYOUT),
  ...Object.keys(TEXT_SYMBOLS),
  ...Object.keys(ACCENTS),
  ...Object.keys(REASONS).filter((name) => /cite|ref$|footnote/i.test(name)),
  ...OVERLAYS,
  ...VERB_COMMANDS,
  ...[
    '\\',
    '(',
    'newline',
    'acadusvalue',
    'textcolor',
    'color',
    'colorbox',
    'href',
    'url',
    'fontsize',
  ],
]);

const MAX_DEPTH = 40;

const DOUBLE_STRUCK: Readonly<Record<string, string>> = {
  C: '\u2102',
  H: '\u210d',
  N: '\u2115',
  P: '\u2119',
  Q: '\u211a',
  R: '\u211d',
  Z: '\u2124',
};

/** Capitals of the script alphabet that Unicode keeps outside its block. */
const SCRIPT: Readonly<Record<string, string>> = {
  B: '\u212c',
  E: '\u2130',
  F: '\u2131',
  H: '\u210b',
  I: '\u2110',
  L: '\u2112',
  M: '\u2133',
  R: '\u211b',
};

function hex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue]
    .map((part) =>
      Math.max(0, Math.min(255, Math.round(part)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

function channels(color: string): [number, number, number] {
  return [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) as [number, number, number];
}

/** An xcolor expression such as `red!50!black`, or a color of a model, as `#rrggbb`. */
export function resolveColor(
  expression: string,
  colors?: ReadonlyMap<string, string>,
  model?: string,
): string | undefined {
  const text = expression.trim();
  if (model) {
    if (model === 'HTML') return /^[0-9a-f]{6}$/i.test(text) ? `#${text.toLowerCase()}` : undefined;
    const parts = text.split(',').map(Number);
    if (parts.length === 0 || parts.some((part) => !Number.isFinite(part))) return undefined;
    const [a = 0, b = 0, c = 0, d = 0] = parts;
    if (model === 'RGB') return hex(a, b, c);
    if (model === 'rgb') return hex(a * 255, b * 255, c * 255);
    if (model === 'gray') return hex(a * 255, a * 255, a * 255);
    if (model === 'cmyk')
      return hex(
        255 * (1 - Math.min(1, a + d)),
        255 * (1 - Math.min(1, b + d)),
        255 * (1 - Math.min(1, c + d)),
      );
    return undefined;
  }
  const parts = text.split('!').map((part) => part.trim());
  const named = (name: string): string | undefined =>
    colors?.get(name) ?? (Object.hasOwn(BASE_COLORS, name) ? BASE_COLORS[name] : undefined);
  let color = named(parts[0] ?? '');
  if (!color) return undefined;
  for (let at = 1; at < parts.length; at += 2) {
    const share = Number(parts[at]) / 100;
    const other = parts[at + 1] === undefined ? '#ffffff' : named(parts[at + 1] as string);
    if (!Number.isFinite(share) || !other) return undefined;
    const [r, g, b] = channels(color);
    const [r2, g2, b2] = channels(other);
    color = hex(
      r * share + r2 * (1 - share),
      g * share + g2 * (1 - share),
      b * share + b2 * (1 - share),
    );
  }
  return color;
}

/** The colors and macros a document defines, for {@link inlineRuns}. Give it the preamble. */
export function textDefinitions(source: string): Required<InlineOptions> {
  const text = stripComments(source);
  const colors = new Map<string, string>();
  const macros = new Map<string, TextMacro>();
  const pattern =
    /\\(?:(definecolor|providecolor)\s*\{([^{}]+)\}\s*\{([^{}]+)\}\s*\{([^{}]+)\}|colorlet\s*\{([^{}]+)\}\s*\{([^{}]+)\}|(?:re|provide)?(?:newcommand|command)\*?\s*(?:\{\s*\\([A-Za-z]+)\s*\}|\\([A-Za-z]+))\s*(?:\[(\d)\])?\s*(?:\[([^\]]*)\])?\s*(?=\{))/g;
  for (const match of text.matchAll(pattern)) {
    if (match[2] !== undefined) {
      const color = resolveColor(match[4] as string, colors, (match[3] as string).trim());
      if (color) colors.set(match[2].trim(), color);
    } else if (match[5] !== undefined) {
      const color = resolveColor(match[6] as string, colors);
      if (color) colors.set(match[5].trim(), color);
    } else {
      const open = match.index + match[0].length;
      const end = groupEnd(text, open);
      const name = match[7] ?? match[8];
      if (end === undefined || !name) continue;
      macros.set(name, {
        args: Number(match[9] ?? 0),
        ...(match[10] === undefined ? {} : { optional: match[10] }),
        body: text.slice(open + 1, end - 1),
      });
    }
  }
  return { colors, macros };
}

function sameStyle(a: TextRun, b: Style): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.monospace === b.monospace &&
    a.smallCaps === b.smallCaps &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    a.color === b.color &&
    a.colorName === b.colorName &&
    a.size === b.size &&
    a.sizePt === b.sizePt &&
    a.vertical === b.vertical &&
    a.link === b.link &&
    a.value === b.value &&
    a.math === b.math
  );
}

class Reader {
  readonly runs: TextRun[] = [];
  readonly unsupported: UnsupportedText[] = [];
  align: InlineText['align'];
  /** Set while text that is not in the source itself is read: a value or the body of a macro. */
  private origin: { from: number; to: number } | undefined;

  constructor(
    private readonly latex: string,
    private readonly values: ReadonlyMap<string, string>,
    private readonly options: InlineOptions,
  ) {}

  private emit(text: string, style: Style, from: number, to: number): void {
    if (text === '') return;
    const place = this.origin ?? { from, to };
    const last = this.runs.at(-1);
    // A space at the start, after a space and after a break prints nothing.
    if (text === ' ' && (!last || /[ \n\u2029]$/.test(last.text))) return;
    if ((text === '\n' || text === '\u2029') && last?.text.endsWith(' ')) {
      last.text = last.text.slice(0, -1);
      if (last.text === '') this.runs.pop();
    }
    const previous = this.runs.at(-1);
    if (text === '\u2029' && (!previous || previous.text.endsWith('\u2029'))) return;
    if (previous && sameStyle(previous, style)) {
      previous.text += text;
      previous.to = Math.max(previous.to, place.to);
    } else {
      const run: TextRun = { text, from: place.from, to: place.to };
      for (const [key, value] of Object.entries(style)) {
        if (value !== undefined) Object.assign(run, { [key]: value });
      }
      this.runs.push(run);
    }
  }

  private refuse(from: number, to: number, reason: string): void {
    const place = this.origin ?? { from, to };
    const last = this.unsupported.at(-1);
    if (last && last.from <= place.from && last.to >= place.to) return;
    this.unsupported.push({
      ...place,
      latex: this.latex.slice(place.from, place.to),
      reason,
    });
  }

  /** Reads text that stands for `[from, to)` of the source. */
  private elsewhere(text: string, style: Style, from: number, to: number, depth: number): void {
    const outer = this.origin;
    this.origin ??= { from, to };
    this.text(text, 0, text.length, style, depth);
    this.origin = outer;
  }

  text(source: string, at: number, end: number, outer: Style, depth: number): void {
    if (depth > MAX_DEPTH) {
      this.refuse(at, end, 'Commands nested too deeply.');
      return;
    }
    let style = outer;
    while (at < end) {
      const char = source.charAt(at);
      const code = source.charCodeAt(at);
      if (isSpace(code) || char === '%') {
        const next = Math.min(end, skipSpace(source, at));
        const blank = /\n[ \t\r]*\n/.test(source.slice(at, next).replace(/%[^\n]*\n/g, ''));
        if (blank) this.emit('\u2029', style, at, next);
        else if (char !== '%' || /\n\s*\n/.test(source.slice(at, next)))
          this.emit(' ', style, at, next);
        at = next;
      } else if (char === '{') {
        const close = groupEnd(source, at, end) ?? end + 1;
        this.text(source, at + 1, Math.min(end, close - 1), style, depth + 1);
        at = Math.min(end, close);
      } else if (char === '}') {
        at++;
      } else if (char === '$') {
        const display = source[at + 1] === '$';
        const open = at + (display ? 2 : 1);
        let close = open;
        while (close < end && source[close] !== '$') close += source[close] === '\\' ? 2 : 1;
        close = Math.min(close, end);
        if (display) this.refuse(at, Math.min(end, close + 2), 'A formula on its own line.');
        else this.math(source, open, close, style, depth + 1);
        at = Math.min(end, close + (display ? 2 : 1));
      } else if (char === '\\') {
        const to = controlEnd(source, at);
        const result = this.command(
          source,
          { from: at, to, name: source.slice(at + 1, to) },
          end,
          style,
          depth,
        );
        style = result.style;
        at = Math.max(to, result.at);
      } else {
        const start = at;
        let text = char;
        at++;
        if (char === '~') text = '\u00a0';
        else if (style.monospace) {
          // Typewriter fonts have no ligatures.
        } else if (char === '-' && source.startsWith('--', start)) {
          text = source[start + 2] === '-' ? '\u2014' : '\u2013';
          at = start + (text === '\u2014' ? 3 : 2);
        } else if (char === '`') {
          text = source[at] === '`' ? '\u201c' : '\u2018';
          if (text === '\u201c') at++;
        } else if (char === "'") {
          text = source[at] === "'" ? '\u201d' : '\u2019';
          if (text === '\u201d') at++;
        } else {
          while (at < end && !/[\s%{}$\\~`'-]/.test(source.charAt(at))) at++;
          text = source.slice(start, at);
        }
        this.emit(text, style, start, at);
      }
    }
  }

  private colorStyle(expression: string, model?: string): Style {
    const color = resolveColor(expression, this.options.colors, model);
    if (color) return { color, colorName: undefined };
    return { color: undefined, colorName: expression.trim() };
  }

  private command(
    source: string,
    command: Command,
    end: number,
    style: Style,
    depth: number,
  ): { at: number; style: Style } {
    const { name, from } = command;
    let at = command.to;
    const done = (next = at, changed = style): { at: number; style: Style } => ({
      at: Math.min(end, next),
      style: changed,
    });
    // A control word takes the spaces after it.
    const afterWord = /^[A-Za-z@]/.test(name) ? skipSpace(source, at, true) : at;

    const macro = this.options.macros?.get(name);
    if (macro) {
      const given: string[] = [];
      let missing = false;
      if (macro.optional !== undefined) {
        const option = argument(source, at, '[', end);
        given.push(option?.text ?? macro.optional);
        at = option?.to ?? at;
      }
      while (given.length < macro.args) {
        const next = argument(source, at, '{', end);
        if (!next) {
          missing = true;
          break;
        }
        given.push(next.text);
        at = next.to;
      }
      if (missing) this.refuse(from, at, `The command \\${name} has too few arguments.`);
      else {
        const body = macro.body.replace(/#([1-9])/g, (_, n: string) => given[Number(n) - 1] ?? '');
        // Every level of expansion may grow the text, so a macro that calls itself stops early.
        this.elsewhere(body, style, from, at, depth + 8);
      }
      return done(macro.args === 0 ? afterWord : at);
    }
    if (name === '\\' || name === 'newline' || name === 'tabularnewline') {
      if (source[at] === '*') at++;
      at = argument(source, at, '[', end)?.to ?? at;
      this.emit('\n', style, from, at);
      return done(name === '\\' ? at : Math.max(at, afterWord));
    }
    if (name === 'par') {
      this.emit('\u2029', style, from, at);
      return done(afterWord);
    }
    if (name === '(') {
      const close = source.indexOf('\\)', at);
      const stop = close < 0 || close > end ? end : close;
      this.math(source, at, stop, style, depth + 1);
      return done(stop + 2);
    }
    if (name === '[') {
      const close = source.indexOf('\\]', at);
      const stop = close < 0 ? end : close + 2;
      this.refuse(from, Math.min(end, stop), 'A formula on its own line.');
      return done(stop);
    }
    if (VERB_COMMANDS.has(name)) {
      const stop = Math.min(end, verbEnd(source, name, at));
      const inner = source.slice(at, stop).replace(/^\*?(\[[^\]]*\])?(\{[^}]*\}(?=.))?/, '');
      this.emit(inner.slice(1, -1), { ...style, monospace: true }, from, stop);
      return done(stop);
    }
    if (name === 'acadusvalue') {
      const id = argument(source, at, '{', end);
      if (!id) return done(afterWord);
      const key = id.text.trim();
      const value = this.values.get(key);
      if (value === undefined) this.emit(`[acadus:${key}]`, { ...style, value: key }, from, id.to);
      else this.elsewhere(value, { ...style, value: key }, from, id.to, depth + 1);
      return done(id.to);
    }
    if (Object.hasOwn(WRAPPERS, name)) {
      at = argument(source, at, '<', end)?.to ?? at;
      const inner = argument(source, at, '{', end);
      if (!inner) return done(afterWord);
      const own = WRAPPERS[name] as Style;
      const changed: Style = {
        ...style,
        ...own,
        ...(own.colorName ? { color: undefined } : {}),
        ...(name === 'emph' ? { italic: !style.italic } : {}),
      };
      this.text(source, inner.from + 1, inner.to - 1, changed, depth + 1);
      return done(inner.to);
    }
    if (Object.hasOwn(DECLARATIONS, name))
      return done(afterWord, { ...style, ...DECLARATIONS[name] });
    if (Object.hasOwn(SIZES, name))
      return done(afterWord, { ...style, size: name as TextSize, sizePt: undefined });
    if (name === 'fontsize') {
      const size = argument(source, at, '{', end);
      const skip = size && argument(source, size.to, '{', end);
      const points = size ? parseFloat(size.text) : Number.NaN;
      if (!skip || !Number.isFinite(points)) return done(afterWord);
      return done(skip.to, { ...style, sizePt: points, size: undefined });
    }
    if (name === 'textcolor' || name === 'color' || name === 'colorbox') {
      const model = argument(source, at, '[', end);
      const color = argument(source, model?.to ?? at, '{', end);
      if (!color) return done(afterWord);
      const changed = { ...style, ...this.colorStyle(color.text, model?.text.trim()) };
      if (name === 'color') return done(skipSpace(source, color.to, true), changed);
      const inner = argument(source, color.to, '{', end);
      if (!inner) return done(color.to);
      if (name === 'colorbox') this.refuse(from, inner.to, 'A colored box behind text.');
      this.text(
        source,
        inner.from + 1,
        inner.to - 1,
        name === 'colorbox' ? style : changed,
        depth + 1,
      );
      return done(inner.to);
    }
    if (name === 'href' || name === 'url' || name === 'nolinkurl') {
      const target = argument(source, at, '{', end);
      if (!target) return done(afterWord);
      const link = target.text.trim().replace(/\\([%#&_~])/g, '$1');
      if (name !== 'href') {
        this.emit(link, { ...style, monospace: true, link }, from, target.to);
        return done(target.to);
      }
      const inner = argument(source, target.to, '{', end);
      if (!inner) return done(target.to);
      this.text(source, inner.from + 1, inner.to - 1, { ...style, link }, depth + 1);
      return done(inner.to);
    }
    if (name === 'centering' || name === 'raggedright' || name === 'raggedleft') {
      this.align = name === 'centering' ? 'center' : name === 'raggedright' ? 'left' : 'right';
      return done(afterWord);
    }
    if (OVERLAYS.has(name)) {
      const overlay = argument(source, at, '<', end);
      if (overlay) at = overlay.to;
      const inner = argument(source, at, '{', end);
      if (overlay) this.refuse(from, inner?.to ?? at, 'Part of the text shows on some steps only.');
      if (!inner) return done(overlay ? at : afterWord);
      if (name !== 'invisible') this.text(source, inner.from + 1, inner.to - 1, style, depth + 1);
      return done(inner.to);
    }
    if (Object.hasOwn(ACCENTS, name)) {
      const start = afterWord;
      const inner = argument(source, start, '{', end);
      const base = inner ? inner.text.trim() : source.charAt(start);
      const letter = base === '\\i' ? 'i' : base === '\\j' ? 'j' : base;
      if (/^\p{L}$/u.test(letter)) {
        const stop = inner?.to ?? start + 1;
        this.emit((letter + ACCENTS[name]).normalize('NFC'), style, from, stop);
        return done(stop);
      }
      // `\c`, `\d` and the like are also names of people's own macros.
      this.refuse(from, inner?.to ?? at, `The command \\${name}.`);
      return done(inner?.to ?? at);
    }
    if (Object.hasOwn(TEXT_SYMBOLS, name)) {
      this.emit(TEXT_SYMBOLS[name] as string, style, from, at);
      return done(/^[A-Za-z]/.test(name) ? afterWord : at);
    }
    if (name === 'begin' || name === 'end') {
      const environment = argument(source, at, '{', end);
      if (!environment) return done(at);
      const known: Readonly<Record<string, InlineText['align']>> = {
        center: 'center',
        flushleft: 'left',
        flushright: 'right',
      };
      const align = known[environment.text];
      if (align) {
        this.align = align;
        return done(skipSpace(source, environment.to, true));
      }
      if (name === 'end') return done(environment.to);
      const tag = `\\end{${environment.text}}`;
      const close = source.indexOf(tag, environment.to);
      const stop = close < 0 ? end : close + tag.length;
      this.refuse(from, Math.min(stop, end), REASONS.begin as string);
      return done(stop);
    }
    if (Object.hasOwn(LAYOUT, name)) {
      if (source[at] === '*') at++;
      at = argument(source, at, '<', end)?.to ?? at;
      at = argument(source, at, '[', end)?.to ?? at;
      const count = LAYOUT[name] as number;
      for (let i = 0; i < count; i++) at = argument(source, at, '{', end)?.to ?? at;
      return done(count === 0 && at === command.to ? afterWord : at);
    }

    // An unknown command: its arguments are read as text, and the caller is told.
    let start: number | undefined;
    const inner: { from: number; to: number }[] = [];
    if (source[at] === '*') at++;
    for (;;) {
      const option = argument(source, at, '[', end) ?? argument(source, at, '<', end);
      const group = option ?? argument(source, at, '{', end);
      if (!group) break;
      if (!option) inner.push({ from: group.from + 1, to: group.to - 1 });
      at = group.to;
      start ??= at;
    }
    this.refuse(from, at, REASONS[name] ?? `The command \\${name} is not known here.`);
    if (!Object.hasOwn(REASONS, name)) {
      const last = inner.at(-1);
      if (last) this.text(source, last.from, last.to, style, depth + 1);
    }
    return done(start === undefined ? afterWord : at);
  }

  /** A formula inside text, as far as one line of Unicode says it. */
  private math(source: string, from: number, to: number, outer: Style, depth: number): void {
    const style: Style = { ...outer, math: true };
    if (depth > MAX_DEPTH) return;
    const letters = { ...style, italic: true };
    const upright = { ...style, italic: false };
    let at = from;
    /** Whether the last thing printed can stand left of a binary operator. */
    let operand = false;
    const operator = (text: string, start: number, stop: number): void => {
      const spaced = operand && !style.vertical;
      this.emit(spaced ? `\u2005${text}\u2005` : text, upright, start, stop);
      operand = false;
    };
    const atom = (start: number): { from: number; to: number; next: number } | undefined => {
      const begin = skipSpace(source, start);
      if (begin >= to) return undefined;
      if (source[begin] === '{') {
        const close = groupEnd(source, begin, to) ?? to + 1;
        return { from: begin + 1, to: Math.min(to, close - 1), next: Math.min(to, close) };
      }
      const next = source[begin] === '\\' ? controlEnd(source, begin) : begin + 1;
      return { from: begin, to: next, next };
    };
    while (at < to) {
      const char = source.charAt(at);
      if (/\s/.test(char)) at++;
      else if (char === '%') at = commentEnd(source, at);
      else if (char === '~') {
        this.emit('\u00a0', upright, at, ++at);
      } else if (char === '^' || char === '_') {
        const inner = atom(at + 1);
        if (!inner) return;
        if (style.vertical) this.refuse(at, inner.next, 'An index on an index.');
        const raised: Style = { ...outer, vertical: char === '^' ? 'super' : 'sub' };
        this.math(source, inner.from, inner.to, raised, depth + 1);
        at = inner.next;
        operand = true;
      } else if (char === '{') {
        const inner = atom(at);
        if (!inner) return;
        this.math(source, inner.from, inner.to, outer, depth + 1);
        at = inner.next;
        operand = true;
      } else if (char === '}') at++;
      else if (char === "'") {
        this.emit('\u2032', upright, at, ++at);
      } else if (char === '\\') {
        const stop = controlEnd(source, at);
        const name = source.slice(at + 1, stop);
        const start = at;
        at = stop;
        if (Object.hasOwn(GREEK, name)) {
          const letter = GREEK[name] as string;
          this.emit(letter, /^[a-z]/.test(name) ? letters : upright, start, stop);
          operand = true;
        } else if (Object.hasOwn(MATH_OPERATORS, name)) {
          operator(MATH_OPERATORS[name] as string, start, stop);
        } else if (Object.hasOwn(MATH_SYMBOLS, name)) {
          this.emit(MATH_SYMBOLS[name] as string, upright, start, stop);
          operand = /^[a-zA-Z%}|]/.test(name) && name !== 'quad' && name !== 'qquad';
        } else if (MATH_FUNCTIONS.has(name)) {
          this.emit(operand ? `\u2009${name}` : name, upright, start, stop);
          operand = true;
          if (!/^\s*[({^_[]/.test(source.slice(stop, to)))
            this.emit('\u2009', upright, start, stop);
        } else if (name === 'left' || name === 'right') {
          if (source[at] === '.') at++;
        } else if (
          /^(displaystyle|textstyle|limits|nolimits|bigl?|bigr|Bigl?|Bigr|biggl?|biggr)$/.test(name)
        ) {
          // Only the size of what follows.
        } else if (Object.hasOwn(MATH_ACCENTS, name)) {
          const inner = atom(at);
          if (!inner) return;
          this.math(source, inner.from, inner.to, outer, depth + 1);
          const last = this.runs.at(-1);
          if (last) last.text = (last.text + MATH_ACCENTS[name]).normalize('NFC');
          if (inner.to - inner.from > 1 && !source.startsWith('\\', inner.from))
            this.refuse(start, inner.next, 'An accent over several letters.');
          at = inner.next;
          operand = true;
        } else if (/^(mathbb|mathcal|mathscr|mathfrak)$/.test(name)) {
          const inner = atom(at);
          if (!inner) return;
          const text = source.slice(inner.from, inner.to).trim();
          if (/^[A-Za-z]+$/.test(text) && name !== 'mathfrak') {
            const base = name === 'mathbb' ? 0x1d538 : 0x1d49c;
            const special = name === 'mathbb' ? DOUBLE_STRUCK : SCRIPT;
            const shown = [...text]
              .map(
                (letter) =>
                  special[letter] ??
                  (/[A-Z]/.test(letter)
                    ? String.fromCodePoint(base + letter.charCodeAt(0) - 65)
                    : letter),
              )
              .join('');
            this.emit(shown, upright, start, inner.next);
          } else this.refuse(start, inner.next, 'Letters of an alphabet that text does not have.');
          at = inner.next;
          operand = true;
        } else if (/^(mathbf|bm|boldsymbol)$/.test(name)) {
          const inner = atom(at);
          if (!inner) return;
          this.math(source, inner.from, inner.to, { ...outer, bold: true }, depth + 1);
          at = inner.next;
          operand = true;
        } else if (
          /^(mathrm|mathsf|mathit|mathtt|operatorname|text\w*|mbox|acadusvalue|textcolor|color|alert)$/.test(
            name,
          )
        ) {
          const plain = /^(mathrm|mathsf|operatorname)$/.test(name);
          if (plain) {
            if (source[at] === '*') at++;
            const inner = atom(at);
            if (!inner) return;
            this.piece(source, inner, upright, depth);
            at = inner.next;
          } else if (name === 'mathit' || name === 'mathtt') {
            const inner = atom(at);
            if (!inner) return;
            const own = name === 'mathit' ? letters : { ...upright, monospace: true };
            this.piece(source, inner, own, depth);
            at = inner.next;
          } else if (name === 'textcolor' || name === 'alert') {
            const color = name === 'alert' ? undefined : argument(source, at, '{', to);
            const inner = atom(color?.to ?? at);
            if (!inner) return;
            const changed = color ? this.colorStyle(color.text) : { colorName: 'alert' };
            this.math(source, inner.from, inner.to, { ...outer, ...changed }, depth + 1);
            at = inner.next;
          } else {
            const result = this.command(
              source,
              { from: start, to: stop, name },
              to,
              upright,
              depth,
            );
            at = Math.max(stop, result.at);
          }
          operand = true;
        } else if (name === 'sqrt' || name === 'frac' || name === 'tfrac' || name === 'nicefrac') {
          const first = atom(at);
          if (!first) return;
          const second = name === 'sqrt' ? undefined : atom(first.next);
          const simple = (part: { from: number; to: number }): boolean =>
            /^\s*([A-Za-z0-9.]|\\[A-Za-z]+|[0-9.]+)\s*$/.test(source.slice(part.from, part.to));
          if (name === 'sqrt') {
            this.emit('\u221a', upright, start, stop);
            const plain = simple(first);
            if (!plain) {
              this.refuse(start, first.next, REASONS.sqrt as string);
              this.emit('(', upright, start, stop);
            }
            this.math(source, first.from, first.to, outer, depth + 1);
            if (!plain) this.emit(')', upright, start, stop);
            at = first.next;
          } else {
            const last = second ?? first;
            this.refuse(start, last.next, REASONS.frac as string);
            for (const [index, part] of (second ? [first, second] : [first]).entries()) {
              const plain = simple(part);
              if (index > 0) this.emit('/', upright, start, stop);
              if (!plain) this.emit('(', upright, start, stop);
              this.math(source, part.from, part.to, outer, depth + 1);
              if (!plain) this.emit(')', upright, start, stop);
            }
            at = last.next;
          }
          operand = true;
        } else {
          const macro = this.options.macros?.get(name);
          if (macro?.args === 0) {
            const outerOrigin = this.origin;
            this.origin ??= { from: start, to: stop };
            this.math(macro.body, 0, macro.body.length, outer, depth + 8);
            this.origin = outerOrigin;
          } else {
            const inner = atom(at);
            const group = inner && source[skipSpace(source, at)] === '{' ? inner : undefined;
            this.refuse(
              start,
              group?.next ?? stop,
              REASONS[name] ?? `The command \\${name} is not known here.`,
            );
            if (group) at = group.next;
          }
          operand = true;
        }
      } else if (/[=<>+*:-]/.test(char)) {
        const shown = char === '-' ? '\u2212' : char === '*' ? '\u2217' : char;
        operator(shown, at, ++at);
      } else if (/[A-Za-z]/.test(char)) {
        this.emit(char, letters, at, ++at);
        operand = true;
      } else {
        const code = source.codePointAt(at) ?? 0;
        const text = String.fromCodePoint(code);
        const start = at;
        at += text.length;
        const list = char === ',' && !style.vertical && /\s/.test(source.charAt(at));
        this.emit(list ? ',\u2009' : text, upright, start, at);
        operand = !/[([,;/]/.test(char);
      }
    }
  }

  private piece(
    source: string,
    part: { from: number; to: number },
    style: Style,
    depth: number,
  ): void {
    this.text(source, part.from, part.to, style, depth + 1);
  }

  result(): InlineText {
    const last = this.runs.at(-1);
    if (last) {
      last.text = last.text.replace(/[ \u2029]+$/, '');
      if (last.text === '') this.runs.pop();
    }
    return {
      runs: this.runs,
      unsupported: this.unsupported,
      ...(this.align ? { align: this.align } : {}),
    };
  }
}

/**
 * The text of a paragraph, item, title or cell as styled runs. `values` has the generated values by id. What
 * runs cannot say is named in `unsupported`, and as much of its text as makes sense is still in the runs.
 */
export function inlineRuns(
  latex: string,
  values: ReadonlyMap<string, string> = new Map(),
  options: InlineOptions = {},
): InlineText {
  const reader = new Reader(latex, values, options);
  reader.text(latex, 0, latex.length, {}, 0);
  return reader.result();
}

/** The same as one plain string, for lists of slides, names and search. */
export function plainText(
  latex: string,
  values: ReadonlyMap<string, string> = new Map(),
  options: InlineOptions = {},
): string {
  return inlineRuns(latex, values, options)
    .runs.map((run) => run.text)
    .join('')
    .replace(/[\s\u2029]+/g, ' ')
    .trim();
}
