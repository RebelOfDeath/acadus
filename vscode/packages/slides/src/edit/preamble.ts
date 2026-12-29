/** Changes of the preamble: packages, theme, aspect ratio, and what stands there about the talk. */
import { PAPER_SIZES, splitOptions } from '../parse';
import { commentEnd, controlEnd, stripComments } from '../tex';
import type { TextChange, TextRange } from '../types';
import { checked, indentAt, insertAt, lineEnd, remove } from './lines';
import { type EditState, refuse } from './state';

/** The preamble with comments as spaces, so that offsets stay. */
function preambleOf(source: string, limit: number): string {
  let out = '';
  let kept = 0;
  for (let at = 0; at < limit;) {
    if (source[at] === '\\') at = controlEnd(source, at);
    else if (source[at] === '%') {
      const end = Math.min(limit, commentEnd(source, at));
      const stop = source[end - 1] === '\n' ? end - 1 : end;
      out += source.slice(kept, at) + ' '.repeat(stop - at);
      kept = stop;
      at = stop;
    } else at++;
  }
  return out + source.slice(kept, limit);
}

interface Found {
  range: TextRange;
  /** Between the brackets; absent without them. */
  options?: TextRange;
  /** Between the braces. */
  name: TextRange;
}

function find(text: string, command: string): Found[] {
  const pattern = new RegExp(`\\\\${command}\\s*(\\[([^\\]]*)\\])?\\s*\\{([^{}]*)\\}`, 'g');
  return [...text.matchAll(pattern)].map((match) => {
    const to = match.index + match[0].length;
    const open = match.index + match[0].indexOf('[') + 1;
    return {
      range: { from: match.index, to },
      ...(match[1] === undefined
        ? {}
        : { options: { from: open, to: open + (match[2] as string).length } }),
      name: { from: to - 1 - (match[3] as string).length, to: to - 1 },
    };
  });
}

/** The start of the line after a command, or the offset after it when something follows on the line. */
function after(source: string, at: number): { at: number; before: string; behind: string } {
  const end = lineEnd(source, at);
  return end < source.length && /^\s*(%.*)?$/.test(source.slice(at, end))
    ? { at: end + 1, before: '', behind: '\n' }
    : { at, before: '\n', behind: '' };
}

/** The part of the preamble that a change of template replaces. A line for the content stands behind it. */
const THEME_PART = /^[ \t]*% acadus:theme begin\b[\s\S]*?^[ \t]*% acadus:theme end[^\n]*/gm;

function addLine(source: string, at: number, line: string): TextChange {
  for (const match of source.matchAll(THEME_PART)) {
    const end = match.index + match[0].length;
    if (at > match.index && at < end) at = end;
  }
  const place = after(source, at);
  return insertAt(place.at, `${place.before}${line}${place.behind}`);
}

function preamble(state: EditState): string {
  const { source, deck } = state;
  if (deck.documentStart < 0) {
    refuse('This file has no preamble. Change it in the file that has \\begin{document}.');
  }
  return preambleOf(source, deck.documentStart);
}

const PACKAGES: readonly { name: string; line: string; needs: RegExp }[] = [
  {
    name: 'textpos',
    line: '\\usepackage[absolute,overlay]{textpos}',
    needs: /\\begin\s*\{textblock\*?\}/,
  },
  { name: 'graphicx', line: '\\usepackage{graphicx}', needs: /\\includegraphics(?![A-Za-z])/ },
  {
    name: 'tikz',
    line: '\\usepackage{tikz}',
    needs: /\\begin\s*\{tikzpicture\}|\\tikz(?![A-Za-z])|\\usetikzlibrary/,
  },
  {
    name: 'array',
    line: '\\usepackage{array}',
    needs: />\{\\(raggedright|centering|raggedleft)\\arraybackslash\}/,
  },
  { name: 'booktabs', line: '\\usepackage{booktabs}', needs: /\\(top|mid|bottom)rule(?![A-Za-z])/ },
  {
    name: 'listings',
    line: '\\usepackage{listings}',
    needs: /\\begin\s*\{lstlisting\}|\\lstinline/,
  },
  { name: 'acadus', line: '\\usepackage{acadus}', needs: /\\acadusvalue(?![A-Za-z])/ },
];
const ALSO: Readonly<Record<string, readonly string[]>> = {
  array: ['tabularx', 'tabulary', 'colortbl'],
  tikz: ['pgfplots', 'tikz-cd', 'circuitikz'],
  acadus: ['acadus-values'],
};

/** The generated values file defines the values only, so `\\input{acadus-values}` does not make the macro known. */
const VALUE_MACRO =
  /\\(?:(?:(?:re)?new|provide)command|DeclareRobustCommand|(?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand|[egx]?def|let)\s*\*?\s*\{?\s*\\acadusvalue(?![A-Za-z])/;

/** Loads the packages that the new text needs and the preamble does not name. */
export function addPackages(state: EditState): void {
  const added = state.added('new');
  const placed = state.added('placed');
  const needed = PACKAGES.filter(
    ({ name, needs }) =>
      needs.test(added) ||
      (name === 'textpos' && needs.test(placed)) ||
      state.replaced.some(({ before, after }) => needs.test(after) && !needs.test(before)),
  );
  if (needed.length === 0) return;
  const { source, deck } = state;
  const own = deck.documentStart >= 0;
  const given = state.context.preamble;
  if (!own && given === undefined) return;
  const text = own
    ? preambleOf(source, deck.documentStart)
    : preambleOf(given as string, (given as string).length);
  const loads = [...find(text, 'usepackage'), ...find(text, 'RequirePackage')];
  const nameOf = (range: TextRange): string[] =>
    text
      .slice(range.from, range.to)
      .split(',')
      .map((name) => name.trim());
  const missing: string[] = [];
  const changes: TextChange[] = [];
  for (const { name, line } of needed) {
    const load = loads.find((entry) =>
      nameOf(entry.name).some((n) => n === name || ALSO[name]?.includes(n)),
    );
    if (!load) {
      if (name !== 'acadus' || !VALUE_MACRO.test(text)) missing.push(line);
      continue;
    }
    if (name !== 'textpos') continue;
    // Without these options the positions count from the text, not from the corner of the page.
    const options = load.options
      ? splitOptions(text.slice(load.options.from, load.options.to))
      : [];
    const lacking = ['absolute', 'overlay'].filter((option) => !options.includes(option));
    if (lacking.length === 0 || /\\TPoptions\s*\{[^}]*absolute/.test(text)) continue;
    if (!own || nameOf(load.name).length > 1) {
      missing.push('\\TPoptions{absolute,overlay}');
    } else if (load.options) {
      changes.push({ range: load.options, text: [...options, ...lacking].join(',') });
    } else changes.push(insertAt(load.name.from - 1, '[absolute,overlay]'));
  }
  if (!own) {
    if (missing.length > 0) {
      refuse(`The file with the preamble needs this line first: ${missing.join(' ')}`);
    }
    return;
  }
  if (missing.length > 0) {
    const last = loads.at(-1) ?? find(text, 'documentclass').at(-1);
    changes.push(addLine(source, last?.range.to ?? 0, missing.join('\n')));
  }
  state.apply(changes);
}

const OPTION = '(?:[[,{]|shape\\s*=)\\s*';
const option = (names: string): RegExp => new RegExp(`${OPTION}(?:${names})\\s*(?=[,\\]}]|$)`, 'm');
const decoration = (names: string): RegExp =>
  new RegExp(`decoration\\s*=\\s*\\{?[^{}]*?\\b(?:${names})\\b`);
const TIPS =
  '(?:Stealth|Latex|Triangle|Circle|Square|Rectangle|Diamond|Kite|Bar|Bracket|Hooks|Tee Barb|Implies|Rays|Butt Cap|Round Cap|Triangle Cap|Straight Barb|Arc Barb|To|Computer Modern Rightarrow)(?![A-Za-z])';

/** TikZ libraries that show in the source of a picture. */
const LIBRARIES: readonly { name: string; needs: RegExp }[] = [
  {
    name: 'positioning',
    needs:
      /[[,{]\s*(?:(?:base |mid )?(?:left|right)|(?:above|below)(?: left| right)?)\s*=[^,\]]*\bof\b|[[,{]\s*on grid\b/,
  },
  // `($(a)!0.5!(b)$)`, which is no formula in a text.
  { name: 'calc', needs: /\(\s*\$\s*(?:[-\d.\\\w]+\s*\*\s*)?\(|\blet\s*\\[pnxy]/ },
  {
    name: 'arrows.meta',
    needs: new RegExp(
      `(?:[[,{\\s][^\\s,[\\]{}]{0,12}-|[<>]\\s*=)\\s*\\{?\\s*[|<>]*\\s*${TIPS}|[[,{]\\s*\\{?${TIPS}(?:\\[[^\\]]*\\])?\\}?\\s*-`,
    ),
  },
  {
    name: 'shapes.geometric',
    needs: option(
      'diamond|ellipse|trapezium|semicircle|regular polygon|star|isosceles triangle|kite|dart|circular sector|cylinder',
    ),
  },
  {
    name: 'shapes.misc',
    needs: option('rounded rectangle|chamfered rectangle|cross out|strike out'),
  },
  {
    name: 'shapes.symbols',
    needs: option(
      'forbidden sign|correct forbidden sign|magnifying glass|cloud|starburst|signal|tape',
    ),
  },
  { name: 'shapes.arrows', needs: option('single arrow|double arrow|arrow box') },
  {
    name: 'shapes.callouts',
    needs: option('(?:rectangle|ellipse|cloud) callout'),
  },
  {
    name: 'shapes.multipart',
    needs: /[[,{=]\s*(?:rectangle|circle|diamond|ellipse) split\b|\\nodepart(?![A-Za-z])/,
  },
  { name: 'fit', needs: /[[,{]\s*(?:rotate )?fit\s*=/ },
  {
    name: 'backgrounds',
    needs:
      /\bon background layer\b|\[[^\]]*\b(?:show background (?:rectangle|grid|top|bottom|left|right)|inner frame (?:x|y|)sep)/,
  },
  {
    name: 'decorations.pathreplacing',
    needs: decoration(
      'brace|calligraphic brace|show path construction|ticks|expanding waves|waves|border',
    ),
  },
  {
    name: 'decorations.pathmorphing',
    needs: decoration('snake|coil|zigzag|straight zigzag|random steps|saw|bent|bumps'),
  },
  { name: 'decorations.markings', needs: /\bmark\s*=\s*(?:at position|between positions)\b/ },
  { name: 'decorations.text', needs: /\btext along path\b/ },
  { name: 'matrix', needs: /\bmatrix of (?:math )?nodes\b/ },
];

/** The libraries that a picture needs, as far as its source shows it. */
export function tikzLibraries(source: string): string[] {
  const text = stripComments(source);
  if (!/\\begin\s*\{tikzpicture\}|\\tikz(?![A-Za-z])/.test(text)) return [];
  return LIBRARIES.filter(({ needs }) => needs.test(text)).map(({ name }) => name);
}

/** Loads TikZ libraries that the preamble does not name. */
export function addLibraries(state: EditState, names: readonly string[]): void {
  for (const name of names) {
    if (typeof name !== 'string' || !/^[A-Za-z][\w.\- ]*$/.test(name)) {
      refuse(`${String(name)} is not the name of a TikZ library.`);
    }
  }
  if (names.length === 0) return;
  const { source, deck } = state;
  const own = deck.documentStart >= 0;
  const given = state.context.preamble;
  if (!own && given === undefined) return;
  const text = own
    ? preambleOf(source, deck.documentStart)
    : preambleOf(given as string, (given as string).length);
  const loads = find(text, 'usetikzlibrary');
  const known = new Set(
    loads.flatMap(({ name }) =>
      text
        .slice(name.from, name.to)
        .split(',')
        .map((entry) => entry.trim()),
    ),
  );
  const missing = [...new Set(names)].filter(
    (name) => !known.has(name) && !(name.startsWith('shapes.') && known.has('shapes')),
  );
  if (missing.length === 0) return;
  const line = `\\usetikzlibrary{${missing.join(',')}}`;
  if (!own) refuse(`The file with the preamble needs this line first: ${line}`);
  const packages = [...find(text, 'usepackage'), ...find(text, 'RequirePackage')].sort(
    (a, b) => a.range.from - b.range.from,
  );
  const last = loads.at(-1) ?? packages.at(-1) ?? find(text, 'documentclass').at(-1);
  state.apply([addLine(source, last?.range.to ?? 0, line)]);
}

/** `null` takes the command away; `undefined` leaves it. */
export interface ThemeChange {
  theme?: string | null;
  /** Options of the theme. They are dropped with a new theme, since they were for the old one. */
  themeOptions?: string | null;
  colorTheme?: string | null;
  fontTheme?: string | null;
}

const THEME_NAME = /^[\w./+-]+$/;

export function setTheme(state: EditState, change: ThemeChange): void {
  const write = (command: string, name?: string | null, options?: string | null): void => {
    if (name === undefined && options === undefined) return;
    if (typeof name === 'string' && !THEME_NAME.test(name)) refuse(`${name} is not a theme name.`);
    if (typeof options === 'string') checked(options, false);
    const text = preamble(state);
    const found = find(text, command).at(-1);
    const wanted =
      name ??
      (name === undefined && found ? text.slice(found.name.from, found.name.to) : undefined);
    if (wanted === undefined) {
      if (name === undefined) refuse('The deck has no theme whose options could be set.');
      if (found) state.apply([remove(state.source, found.range)]);
      return;
    }
    const line = `\\${command}${options ? `[${options}]` : ''}{${wanted}}`;
    if (found) {
      const same = text.slice(found.name.from, found.name.to).trim() === wanted;
      if (same && options === undefined) return;
      state.apply([{ range: found.range, text: line }]);
      return;
    }
    // Color and font themes come after the theme, which would load its own over them.
    const before =
      command === 'usetheme'
        ? undefined
        : (find(text, 'usecolortheme').at(-1) ?? find(text, 'usetheme').at(-1));
    const first = /\\use(?:color|font|inner|outer)theme(?![A-Za-z])/.exec(text);
    if (!before && first && command === 'usetheme') {
      state.apply([insertAt(first.index, `${line}\n${indentAt(state.source, first.index)}`)]);
      return;
    }
    const place = before ?? find(text, 'documentclass').at(-1);
    state.apply([addLine(state.source, place?.range.to ?? 0, line)]);
  };
  write('usetheme', change.theme, change.themeOptions);
  write('usecolortheme', change.colorTheme);
  write('usefonttheme', change.fontTheme);
}

export function setAspectRatio(state: EditState, ratio: string): void {
  if (!Object.hasOwn(PAPER_SIZES, ratio)) {
    refuse(`Beamer has the aspect ratios ${Object.keys(PAPER_SIZES).join(', ')}.`);
  }
  const text = preamble(state);
  const found = find(text, 'documentclass').at(-1);
  if (!found) refuse('The document has no \\documentclass.');
  if (!found.options) {
    state.apply([insertAt(found.name.from - 1, `[aspectratio=${ratio}]`)]);
    return;
  }
  const options = text.slice(found.options.from, found.options.to);
  const known = /aspectratio\s*=\s*\w+/.exec(options);
  if (known) {
    const from = found.options.from + known.index;
    state.apply([{ range: { from, to: from + known[0].length }, text: `aspectratio=${ratio}` }]);
  } else {
    const comma = options.trim() === '' ? '' : ',';
    state.apply([insertAt(found.options.from, `aspectratio=${ratio}${comma}`)]);
  }
}

export type MetadataField = 'title' | 'subtitle' | 'author' | 'institute' | 'date';
const FIELDS: readonly MetadataField[] = ['title', 'subtitle', 'author', 'institute', 'date'];

export function setMetadata(state: EditState, field: MetadataField, text: string): void {
  if (!FIELDS.includes(field)) refuse(`A deck has ${FIELDS.join(', ')}, and no ${String(field)}.`);
  const value = checked(text);
  const { source, deck } = state;
  const known = deck.metadata[field];
  if (known) {
    state.apply([{ range: known.range, text: value }]);
    return;
  }
  const head = preamble(state);
  // In the usual order, after the last of those that come before it.
  const before = FIELDS.slice(0, FIELDS.indexOf(field))
    .map((name) => deck.metadata[name])
    .filter((entry) => entry !== undefined && entry.range.to < head.length)
    .map((entry) => (entry as { range: TextRange }).range.to + 1);
  const line = `\\${field}{${value}}`;
  state.apply([
    before.length > 0
      ? addLine(source, Math.max(...before), line)
      : insertAt(deck.documentStart, `${line}\n`),
  ]);
}
