/** Beamer source as slides and elements. It never throws: what it does not know is `raw`. */
import { pictureOffsets } from './figures';
import { intersectSteps, isOverlaySpec, OverlayState, showsOn } from './overlays';
import {
  argument,
  type Command,
  commentEnd,
  controlEnd,
  environmentName,
  groupEnd,
  isSpace,
  nextCommand,
  skipSpace,
  stripComments,
  VERB_COMMANDS,
  VERBATIM_ENVIRONMENTS,
  verbEnd,
} from './tex';
import { isTextCommand } from './text';
import type {
  Deck,
  DeckTheme,
  ListItem,
  Placement,
  Slide,
  SlideElement,
  SlideNote,
  StepRange,
  TextRange,
} from './types';

const LISTS: ReadonlySet<string> = new Set(['itemize', 'enumerate', 'description']);
export const WRAPPER_COMMANDS: ReadonlySet<string> = new Set([
  'only',
  'uncover',
  'visible',
  'onslide',
]);
export const WRAPPER_ENVIRONMENTS: ReadonlySet<string> = new Set([
  'uncoverenv',
  'onlyenv',
  'visibleenv',
  'actionenv',
]);
/** Environments that only place their content. */
const PLACING: ReadonlySet<string> = new Set([
  'center',
  'flushleft',
  'flushright',
  'figure',
  'figure*',
  'table',
  'table*',
  'adjustbox',
]);
export const MATH_ENVIRONMENTS: ReadonlySet<string> = new Set([
  'displaymath',
  'equation',
  'equation*',
  'align',
  'align*',
  'gather',
  'gather*',
  'multline',
  'multline*',
  'flalign',
  'flalign*',
  'alignat',
  'alignat*',
  'eqnarray',
  'eqnarray*',
]);
const TABLES: ReadonlySet<string> = new Set([
  'tabular',
  'tabular*',
  'tabularx',
  'tabulary',
  'longtable',
  'tblr',
  'NiceTabular',
]);
/** Blocks whose title is an argument in braces. */
export const TITLED_BLOCKS: ReadonlySet<string> = new Set(['block', 'alertblock', 'exampleblock']);
/** Blocks whose title is optional, in brackets. */
const THEOREMS: ReadonlySet<string> = new Set([
  'theorem',
  'lemma',
  'corollary',
  'proposition',
  'definition',
  'definitions',
  'example',
  'examples',
  'fact',
  'problem',
  'solution',
  'proof',
  'remark',
]);
const PICTURES: ReadonlySet<string> = new Set(['tikzpicture', 'tikzpicture*']);

function startsElement(environment: string): boolean {
  return (
    LISTS.has(environment) ||
    WRAPPER_ENVIRONMENTS.has(environment) ||
    PLACING.has(environment) ||
    MATH_ENVIRONMENTS.has(environment) ||
    TABLES.has(environment) ||
    TITLED_BLOCKS.has(environment) ||
    THEOREMS.has(environment) ||
    PICTURES.has(environment) ||
    VERBATIM_ENVIRONMENTS.has(environment) ||
    environment === 'columns' ||
    environment === 'textblock*' ||
    environment === 'textblock'
  );
}

/** Commands that set something and show nothing, with the number of their arguments. */
const DIRECTIVES: Readonly<Record<string, number>> = {
  centering: 0,
  raggedright: 0,
  raggedleft: 0,
  justifying: 0,
  tiny: 0,
  scriptsize: 0,
  footnotesize: 0,
  small: 0,
  normalsize: 0,
  large: 0,
  Large: 0,
  LARGE: 0,
  huge: 0,
  Huge: 0,
  bfseries: 0,
  mdseries: 0,
  itshape: 0,
  upshape: 0,
  ttfamily: 0,
  sffamily: 0,
  rmfamily: 0,
  normalfont: 0,
  selectfont: 0,
  normalcolor: 0,
  color: 1,
  fontsize: 2,
  linespread: 1,
  vfill: 0,
  vfil: 0,
  vss: 0,
  vspace: 1,
  hspace: 1,
  hfill: 0,
  hfil: 0,
  smallskip: 0,
  medskip: 0,
  bigskip: 0,
  noindent: 0,
  indent: 0,
  par: 0,
  relax: 0,
  ignorespaces: 0,
  leavevmode: 0,
  nointerlineskip: 0,
  strut: 0,
  setlength: 2,
  addtolength: 2,
  settowidth: 2,
  setcounter: 2,
  addtocounter: 2,
  setbeamercolor: 2,
  setbeamerfont: 2,
  setbeamercovered: 1,
  setbeamersize: 1,
  usebeamerfont: 1,
  usebeamercolor: 1,
  label: 1,
  thispagestyle: 1,
  pagestyle: 1,
  newcommand: 2,
  renewcommand: 2,
  providecommand: 2,
  newlength: 1,
  tikzset: 1,
  pgfplotsset: 1,
  usetikzlibrary: 1,
  usepgfplotslibrary: 1,
  lstset: 1,
  setminted: 1,
  definecolor: 3,
  colorlet: 2,
  rowcolors: 3,
  captionsetup: 1,
  hypersetup: 1,
  framebreak: 0,
  noframebreak: 0,
  allowframebreaks: 0,
  newpage: 0,
  clearpage: 0,
  pagebreak: 0,
  transduration: 1,
  animate: 0,
  animatevalue: 3,
  nocite: 1,
  logo: 1,
  phantomsection: 0,
  metroset: 1,
  acadusfigure: 1,
  addtobeamertemplate: 3,
  hypertarget: 2,
  graphicspath: 1,
};

const DEFINITIONS: ReadonlySet<string> = new Set([
  'newcommand',
  'renewcommand',
  'providecommand',
  'DeclareRobustCommand',
  'NewDocumentCommand',
  'RenewDocumentCommand',
  'newenvironment',
  'renewenvironment',
  'NewDocumentEnvironment',
  'AtBeginSection',
  'AtBeginSubsection',
  'AtBeginSubsubsection',
  'AtBeginPart',
  'AtBeginLecture',
  'AtBeginDocument',
  'AtEndDocument',
  'setbeamertemplate',
  'defbeamertemplate',
  'addtobeamertemplate',
  'def',
  'gdef',
  'edef',
  'let',
]);

/** Commands of TeX itself that do not start a line of text. */
const PRIMITIVES: ReadonlySet<string> = new Set(
  (
    'hrule vrule kern penalty vbox vtop hbox vcenter halign valign moveleft moveright raise lower unhbox unvbox ' +
    'copy box input include bgroup egroup begingroup endgroup advance multiply divide global expandafter if ifnum ' +
    'ifdim ifx ifcase else fi loop foreach csname directlua special openout write immediate'
  ).split(' '),
);

const TRANSITION = /^trans(?!duration|parent)[a-z]+$/;
const METADATA = ['title', 'subtitle', 'author', 'institute', 'date'] as const;
/** Commands that scale or frame one thing, with the number of arguments before it. */
const BOXES: Readonly<Record<string, number>> = {
  resizebox: 2,
  scalebox: 1,
  adjustbox: 1,
  centerline: 0,
  fbox: 0,
  makebox: 0,
  mbox: 0,
  framebox: 0,
  rotatebox: 1,
  raisebox: 1,
  noindent: 0,
};

/** Paper sizes of Beamer's `aspectratio`, in cm, as `beamer.cls` sets them. */
export const PAPER_SIZES: Readonly<Record<string, readonly [number, number]>> = {
  '169': [16, 9],
  '1610': [16, 10],
  '43': [12.8, 9.6],
  '149': [14, 9],
  '141': [14.85, 10.5],
  '54': [12.5, 10],
  '32': [13.5, 9],
  '2013': [14, 9.1],
};

const CM: Readonly<Record<string, number>> = {
  cm: 1,
  mm: 0.1,
  in: 2.54,
  pt: 2.54 / 72.27,
  bp: 2.54 / 72,
  pc: (12 * 2.54) / 72.27,
};

/** A length in cm. `undefined` when only TeX knows it. */
function centimetres(text: string, paper: readonly [number, number]): number | undefined {
  const match =
    /^\s*([+-]?(?:\d+\.?\d*|\.\d+)?)\s*(cm|mm|in|pt|bp|pc|\\paperwidth|\\paperheight)\s*$/.exec(
      text,
    );
  if (!match) return undefined;
  const number = match[1] === '' || match[1] === '+' ? 1 : match[1] === '-' ? -1 : Number(match[1]);
  const unit = match[2] as string;
  if (unit === '\\paperwidth') return number * paper[0];
  if (unit === '\\paperheight') return number * paper[1];
  return match[1] === '' ? undefined : number * (CM[unit] as number);
}

/** The offset after the spaces and one line break that follow `at`, when nothing else is on the line. */
function lineRest(source: string, at: number, to: number): boolean {
  while (at < to) {
    const char = source[at];
    if (char === '\n' || char === '%') return true;
    if (char !== ' ' && char !== '\t' && char !== '\r') return false;
    at++;
  }
  return true;
}

/** Whether a blank line, or the end, follows `at`. */
function blankLineAt(source: string, at: number, to: number): boolean {
  let breaks = 0;
  while (at < to) {
    const code = source.charCodeAt(at);
    if (code === 10) {
      if (++breaks > 1) return true;
      at++;
    } else if (isSpace(code)) at++;
    else if (code === 37) {
      at = commentEnd(source, at);
      breaks = 1;
    } else return false;
  }
  return true;
}

export function trimRange(source: string, from: number, to: number): TextRange {
  while (from < to && isSpace(source.charCodeAt(from))) from++;
  while (to > from && isSpace(source.charCodeAt(to - 1))) to--;
  // `\ ` at the end is a space someone asked for.
  if (to > from && source[to - 1] === '\\' && source[to - 2] !== '\\' && to < source.length) to++;
  return { from, to };
}

/** The offsets of `\end` that closes an environment whose `\begin{name}` ends at `at`. */
export function environmentEnd(
  source: string,
  name: string,
  at: number,
  limit: number,
): { from: number; to: number } | undefined {
  const tag = `\\end{${name}}`;
  if (VERBATIM_ENVIRONMENTS.has(name)) {
    const from = source.indexOf(tag, at);
    return from < 0 || from >= limit ? undefined : { from, to: from + tag.length };
  }
  let depth = 1;
  let command = nextCommand(source, at, limit);
  while (command) {
    let next = command.to;
    if (command.name === 'begin' || command.name === 'end') {
      const environment = environmentName(source, command.to);
      if (environment) {
        next = environment.to;
        if (environment.name === name) {
          depth += command.name === 'begin' ? 1 : -1;
          if (depth === 0) return { from: command.from, to: environment.to };
        } else if (command.name === 'begin' && VERBATIM_ENVIRONMENTS.has(environment.name)) {
          const close = source.indexOf(`\\end{${environment.name}}`, next);
          if (close >= 0 && close < limit) next = close + environment.name.length + 6;
        }
      }
    } else if (VERB_COMMANDS.has(command.name)) next = verbEnd(source, command.name, command.to);
    command = nextCommand(source, next, limit);
  }
  return undefined;
}

/** The parts of an option list, split at commas outside braces and brackets. */
export function splitOptions(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (char === '\\') at++;
    else if (char === '{' || char === '[') depth++;
    else if (char === '}' || char === ']') depth--;
    else if (char === ',' && depth === 0) {
      parts.push(text.slice(from, at));
      from = at + 1;
    }
  }
  parts.push(text.slice(from));
  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

type Draft = Omit<SlideElement, 'id' | 'children'> & { children?: Draft[] };

/** Reads the body of one frame. */
class FrameReader {
  private readonly overlays = new OverlayState();
  private defaults = '';
  readonly notes: SlideNote[] = [];
  title: Slide['title'];
  subtitle: Slide['subtitle'];
  transition: string | undefined;

  constructor(
    private readonly source: string,
    private readonly pictures: ReadonlyMap<number, number>,
    private readonly paper: readonly [number, number],
    defaults: string | undefined,
  ) {
    this.defaults = defaults ?? '';
  }

  get last(): number {
    return this.overlays.last;
  }

  private steps(outer: readonly StepRange[], spec: string | undefined): StepRange[] {
    const own = spec === undefined ? [] : this.overlays.resolve(spec);
    return intersectSteps(intersectSteps(outer, this.overlays.base), own);
  }

  private overlayAt(at: number, to: number): { text: string; to: number } | undefined {
    const spec = argument(this.source, at, '<', to);
    return spec && isOverlaySpec(spec.text) ? { text: spec.text, to: spec.to } : undefined;
  }

  /** Counts the overlay specifications inside text whose parts are no elements of their own. */
  private scan(from: number, to: number): void {
    const { source } = this;
    let at = from;
    while (at < to) {
      const code = source.charCodeAt(at);
      if (code === 37) at = commentEnd(source, at);
      else if (code === 92) {
        const end = controlEnd(source, at);
        const name = source.slice(at + 1, end);
        at = end;
        if (VERB_COMMANDS.has(name)) at = verbEnd(source, name, at);
        else if (name === 'pause') at = this.pause(at, to);
        else if (name === 'begin') {
          const environment = environmentName(source, at);
          if (!environment) continue;
          at = environment.to;
          if (VERBATIM_ENVIRONMENTS.has(environment.name)) {
            at = environmentEnd(source, environment.name, at, to)?.to ?? to;
            continue;
          }
          const list = LISTS.has(environment.name) ? argument(source, at, '[', to) : undefined;
          if (list?.text.trim().startsWith('<')) at = list.to;
        }
        if (source[at] !== '<') continue;
        const spec = this.overlayAt(at, to);
        if (!spec) continue;
        const steps = this.overlays.resolve(spec.text);
        at = spec.to;
        if (name === 'onslide' && source[skipSpace(source, at, true)] !== '{')
          this.overlays.base = steps;
      } else if (code === 60 && /[={]\s*$/.test(source.slice(Math.max(from, at - 3), at))) {
        // `visible on=<2->` of TikZ.
        const spec = this.overlayAt(at, to);
        if (spec) this.overlays.resolve(spec.text);
        at = spec?.to ?? at + 1;
      } else at++;
    }
  }

  private pause(at: number, to: number): number {
    const option = this.source[at] === '[' ? argument(this.source, at, '[', to) : undefined;
    const target = option ? Number(option.text) : undefined;
    this.overlays.pause(target !== undefined && Number.isInteger(target) ? target : undefined);
    return option?.to ?? at;
  }

  /** The elements between two offsets, in source order. */
  blocks(from: number, to: number, outer: readonly StepRange[], depth = 0): Draft[] {
    const { source } = this;
    const found: Draft[] = [];
    if (depth > 30) {
      const range = trimRange(source, from, to);
      return range.to > range.from ? [{ kind: 'raw', range, innerRange: range, steps: [] }] : [];
    }
    let at = from;
    while (at < to) {
      at = skipSpace(source, at);
      if (at >= to) break;
      const next = this.block(at, to, outer, depth, found);
      at = Math.max(next, at + 1);
    }
    return found;
  }

  private block(
    at: number,
    to: number,
    outer: readonly StepRange[],
    depth: number,
    found: Draft[],
  ): number {
    const { source } = this;
    const char = source[at];
    if (char === '}') return at + 1;
    if (char === '{') {
      const end = groupEnd(source, at, to);
      if (end !== undefined && this.hasBlock(at + 1, end - 1)) {
        const inner = this.blocks(at + 1, end - 1, outer, depth + 1);
        const wrapped = this.wrap(inner, { from: at, to: end }, at + 1, end - 1, outer);
        if (wrapped) found.push(wrapped);
        return end;
      }
      return this.paragraph(at, to, outer, depth, found);
    }
    if (char === '$' && source[at + 1] === '$') {
      const close = source.indexOf('$$', at + 2);
      const end = close < 0 || close >= to ? to : close + 2;
      return this.simple('math', at, end, outer, found);
    }
    if (char !== '\\') return this.paragraph(at, to, outer, depth, found);

    const end = controlEnd(source, at);
    const command: Command = { from: at, to: end, name: source.slice(at + 1, end) };
    const { name } = command;
    if (name === 'begin') {
      const environment = environmentName(source, end);
      if (environment) return this.environment(at, environment, to, outer, depth, found);
      return this.paragraph(at, to, outer, depth, found);
    }
    if (name === '[') {
      const close = source.indexOf('\\]', end);
      return this.simple('math', at, close < 0 || close >= to ? to : close + 2, outer, found);
    }
    if (name === 'end') return environmentName(source, end)?.to ?? end;
    if (name === 'frametitle' || name === 'framesubtitle') {
      let next = this.overlayAt(end, to)?.to ?? end;
      next = argument(source, next, '[', to)?.to ?? next;
      const text = argument(source, next, '{', to);
      if (!text) return next;
      const value = { text: text.text, range: { from: text.from + 1, to: text.to - 1 } };
      if (name === 'frametitle') this.title ??= value;
      else this.subtitle ??= value;
      return text.to;
    }
    if (name === 'note') {
      const note = readNote(source, command, to);
      if (note) this.notes.push(note);
      return note?.range.to ?? end;
    }
    if (name === 'pause') return this.pause(end, to);
    if (TRANSITION.test(name)) {
      this.transition ??= name;
      const spec = this.overlayAt(end, to);
      return argument(source, spec?.to ?? end, '[', to)?.to ?? spec?.to ?? end;
    }
    if (WRAPPER_COMMANDS.has(name)) {
      const next = this.wrapper(command, to, outer, depth, found);
      if (next !== undefined) return next;
    }
    if (name === 'titlepage' || name === 'maketitle')
      return this.simple('titlepage', at, end, outer, found);
    if (name === 'tableofcontents') {
      const spec = this.overlayAt(end, to);
      const next = argument(source, spec?.to ?? end, '[', to)?.to ?? spec?.to ?? end;
      return this.simple('toc', at, next, outer, found);
    }
    if (/^(lstinputlisting|inputminted|verbatiminput|VerbatimInput)$/.test(name)) {
      let next = argument(source, end, '[', to)?.to ?? end;
      for (let count = name === 'inputminted' ? 2 : 1; count > 0; count--)
        next = argument(source, next, '{', to)?.to ?? next;
      return this.simple('code', at, next, outer, found);
    }
    if (name === 'caption') {
      const option = argument(source, end, '[', to);
      const text = argument(source, option?.to ?? end, '{', to);
      if (!text) return end;
      this.scan(text.from, text.to);
      found.push({
        kind: 'text',
        range: { from: at, to: text.to },
        innerRange: { from: text.from + 1, to: text.to - 1 },
        steps: this.steps(outer, undefined),
      });
      return text.to;
    }
    if (Object.hasOwn(DIRECTIVES, name)) return this.directive(command, to);
    if (
      name === 'setbeamertemplate' ||
      name === 'def' ||
      name === 'let' ||
      name === 'vskip' ||
      name === 'hskip'
    )
      return definitionEnd(source, command, to);
    return this.paragraph(at, to, outer, depth, found);
  }

  private directive(command: Command, to: number): number {
    const { source } = this;
    let at = command.to;
    if (source[at] === '*') at++;
    at = this.overlayAt(at, to)?.to ?? at;
    let count = DIRECTIVES[command.name] as number;
    if (count === 0 && !/^(noindent|par|animate|pagebreak|allowframebreaks)$/.test(command.name))
      return at;
    if (source[at] === '[') at = argument(source, at, '[', to)?.to ?? at;
    while (count > 0) {
      const next = skipSpace(source, at, true);
      if (source[next] === '\\') at = controlEnd(source, next);
      else if (source[next] === '[') {
        const option = argument(source, next, '[', to);
        if (!option) return at;
        at = option.to;
        continue;
      } else {
        const group = argument(source, next, '{', to);
        if (!group) return at;
        at = group.to;
      }
      count--;
    }
    return Math.min(at, to);
  }

  private simple(
    kind: SlideElement['kind'],
    from: number,
    to: number,
    outer: readonly StepRange[],
    found: Draft[],
  ): number {
    if (kind !== 'code') this.scan(from, to);
    const range = { from, to };
    found.push({ kind, range, innerRange: { ...range }, steps: this.steps(outer, undefined) });
    return to;
  }

  /** Whether something in the text makes an element of its own. */
  private hasBlock(from: number, to: number): boolean {
    const { source } = this;
    let command = nextCommand(source, from, to);
    while (command) {
      if (command.name === '[' || command.name === 'includegraphics') return true;
      if (command.name === 'titlepage' || command.name === 'tableofcontents') return true;
      let next = command.to;
      if (command.name === 'begin') {
        const environment = environmentName(source, command.to);
        if (environment) return true;
      } else if (VERB_COMMANDS.has(command.name)) next = verbEnd(source, command.name, next);
      command = nextCommand(source, next, to);
    }
    return stripComments(source.slice(from, to)).includes('$$');
  }

  /** One element for what is inside a wrapper: the element itself, one text, or a group. */
  private wrap(
    inner: Draft[],
    range: TextRange,
    from: number,
    to: number,
    outer: readonly StepRange[],
    more: { overlay?: string; placement?: Placement; keep?: boolean } = {},
  ): Draft | undefined {
    const own = {
      ...(more.overlay === undefined ? {} : { overlay: more.overlay }),
      ...(more.placement === undefined ? {} : { placement: more.placement }),
    };
    const content = trimRange(this.source, from, to);
    const only = inner[0];
    if (!only) {
      if (!more.keep) return undefined;
      const empty = content.to === content.from;
      return {
        kind: empty ? 'text' : 'raw',
        range,
        innerRange: content,
        steps: this.steps(outer, undefined),
        ...own,
      };
    }
    if (inner.length === 1) {
      return { ...only, range, ...own };
    }
    const steps = inner.every((child) => child.steps.length === 0) ? [] : [...only.steps];
    if (inner.every((child) => child.kind === 'text' && !child.placement && !child.overlay)) {
      const last = inner.at(-1) as Draft;
      return {
        kind: 'text',
        range,
        innerRange: { from: only.range.from, to: last.range.to },
        steps,
        ...own,
      };
    }
    return {
      kind: 'column',
      range,
      innerRange: content,
      steps: this.steps(outer, undefined),
      ...own,
      children: inner,
    };
  }

  /** `\only<2>{...}` and the like, when it holds an element. `undefined` when it is part of a paragraph. */
  private wrapper(
    command: Command,
    to: number,
    outer: readonly StepRange[],
    depth: number,
    found: Draft[],
  ): number | undefined {
    const { source } = this;
    const star = command.name === 'onslide' && /[*+]/.test(source.charAt(command.to)) ? 1 : 0;
    const spec = this.overlayAt(command.to + star, to);
    const group = argument(source, spec?.to ?? command.to + star, '{', to);
    if (!group) {
      if (command.name !== 'onslide') return undefined;
      this.overlays.base = spec ? this.overlays.resolve(spec.text) : [];
      return spec?.to ?? command.to;
    }
    if (!this.hasBlock(group.from + 1, group.to - 1) && !this.onlyWrappers(command.from, to))
      return undefined;
    const steps = intersectSteps(outer, spec ? this.overlays.resolve(spec.text) : []);
    const inner = this.blocks(group.from + 1, group.to - 1, steps, depth + 1);
    const range = { from: command.from, to: group.to };
    const element = this.wrap(inner, range, group.from + 1, group.to - 1, steps, {
      keep: true,
      ...(spec ? { overlay: spec.text } : {}),
    });
    if (element) found.push(element);
    return group.to;
  }

  /** Whether the rest of the paragraph is nothing but overlay commands with their text. */
  private onlyWrappers(at: number, to: number): boolean {
    const { source } = this;
    for (;;) {
      if (source[at] !== '\\') return false;
      const end = controlEnd(source, at);
      const name = source.slice(at + 1, end);
      if (!WRAPPER_COMMANDS.has(name)) return this.stopsParagraph({ from: at, to: end, name }, to);
      const spec = this.overlayAt(end, to);
      const group = argument(source, spec?.to ?? end, '{', to);
      if (!group) return name === 'onslide';
      if (blankLineAt(source, group.to, to)) return true;
      at = skipSpace(source, group.to);
    }
  }

  private environment(
    at: number,
    environment: { name: string; to: number },
    to: number,
    outer: readonly StepRange[],
    depth: number,
    found: Draft[],
  ): number {
    const { source } = this;
    const { name } = environment;
    const end = environmentEnd(source, name, environment.to, to) ?? { from: to, to };
    const range = { from: at, to: end.to };
    const spec = this.overlayAt(environment.to, end.from);
    const open = spec?.to ?? environment.to;
    const overlay = spec ? { overlay: spec.text } : {};

    if (name === 'comment') return end.to;
    if (VERBATIM_ENVIRONMENTS.has(name)) return this.simple('code', at, end.to, outer, found);
    if (LISTS.has(name)) {
      const steps = this.steps(outer, spec?.text);
      const items: ListItem[] = [];
      this.list(name, open, end.from, 0, outer, items);
      found.push({ kind: 'list', range, innerRange: { ...range }, steps, ...overlay, items });
      return end.to;
    }
    if (name === 'textblock*') {
      const width = argument(source, environment.to, '{', end.from);
      const anchor = width && argument(source, width.to, '[', end.from);
      const start = width ? skipSpace(source, anchor?.to ?? width.to, true) : -1;
      const close = start >= 0 && source[start] === '(' ? source.indexOf(')', start) : -1;
      if (width && close > 0 && close < end.from) {
        const parts = source.slice(start + 1, close).split(',');
        const x = centimetres(parts[0] ?? '', this.paper);
        const y = centimetres(parts[1] ?? '', this.paper);
        const w = centimetres(width.text, this.paper);
        const plain = !anchor || /^\s*0*\.?0*\s*,\s*0*\.?0*\s*$/.test(anchor.text);
        const known =
          plain && parts.length === 2 && x !== undefined && y !== undefined && w !== undefined;
        const inner = this.blocks(close + 1, end.from, outer, depth + 1);
        const element = this.wrap(inner, range, close + 1, end.from, outer, {
          keep: true,
          ...(known
            ? { placement: { x, y, width: w, argsRange: { from: width.from, to: close + 1 } } }
            : {}),
        });
        if (element) found.push(element);
        return end.to;
      }
    }
    if (WRAPPER_ENVIRONMENTS.has(name)) {
      const steps = intersectSteps(outer, spec ? this.overlays.resolve(spec.text) : []);
      const inner = this.blocks(open, end.from, steps, depth + 1);
      const element = this.wrap(inner, range, open, end.from, steps, { keep: true, ...overlay });
      if (element) found.push(element);
      return end.to;
    }
    if (PLACING.has(name)) {
      let start = argument(source, open, '[', end.from)?.to ?? open;
      if (name === 'adjustbox') start = argument(source, start, '{', end.from)?.to ?? start;
      const inner = this.blocks(start, end.from, outer, depth + 1);
      const text = inner.every((child) => child.kind === 'text');
      const element = this.wrap(inner, range, start, end.from, outer, { ...overlay });
      if (element) {
        // The environment says how the text is aligned, so it stays part of the text.
        if (text && element.kind === 'text') element.innerRange = { ...range };
        found.push(element);
      }
      return end.to;
    }
    if (MATH_ENVIRONMENTS.has(name)) return this.simple('math', at, end.to, outer, found);
    if (TABLES.has(name)) return this.simple('table', at, end.to, outer, found);
    if (PICTURES.has(name)) {
      this.simple('tikz', at, end.to, outer, found);
      const index = this.pictures.get(at);
      const element = found.at(-1);
      if (index !== undefined && element) element.figureIndex = index;
      return end.to;
    }
    if (TITLED_BLOCKS.has(name) || THEOREMS.has(name)) {
      const titled = TITLED_BLOCKS.has(name);
      const title = argument(source, open, titled ? '{' : '[', end.from);
      // `\begin{block}{Title}<2->` is allowed too.
      const late = spec ? undefined : this.overlayAt(title?.to ?? open, end.from);
      const written = spec?.text ?? late?.text;
      const steps = this.steps(outer, written ?? (this.defaults || undefined));
      const start = late?.to ?? title?.to ?? open;
      const children = this.blocks(start, end.from, steps, depth + 1);
      found.push({
        kind: 'block',
        range,
        innerRange: { ...range },
        steps,
        ...(written === undefined ? {} : { overlay: written }),
        block: {
          style: name,
          title: title?.text ?? '',
          titleRange: title ? { from: title.from + 1, to: title.to - 1 } : { from: open, to: open },
        },
        children,
      });
      return end.to;
    }
    if (name === 'columns') {
      const steps = this.steps(outer, spec?.text);
      const start = argument(source, open, '[', end.from)?.to ?? open;
      const children = this.columns(start, end.from, steps, depth);
      found.push({ kind: 'columns', range, innerRange: { ...range }, steps, ...overlay, children });
      return end.to;
    }

    // An environment that is not known here, with what follows it on the same line.
    let stop = end.to;
    if (!lineRest(source, stop, to)) stop = this.paragraphEnd(stop, to).to;
    return this.simple('raw', at, stop, outer, found);
  }

  private columns(from: number, to: number, outer: readonly StepRange[], depth: number): Draft[] {
    const { source } = this;
    const found: Draft[] = [];
    const add = (range: TextRange, open: number, close: number): void => {
      const option = argument(source, open, '[', close);
      const spec = this.overlayAt(option?.to ?? open, close);
      const width = argument(source, spec?.to ?? option?.to ?? open, '{', close);
      const late = spec ? undefined : this.overlayAt(width?.to ?? open, close);
      const overlay = spec?.text ?? late?.text;
      const start = late?.to ?? width?.to ?? open;
      const steps = this.steps(outer, overlay);
      const children = this.blocks(start, close, steps, depth + 1);
      found.push({
        kind: 'column',
        range,
        innerRange: trimRange(source, start, close),
        steps,
        ...(overlay === undefined ? {} : { overlay }),
        columnWidth: width?.text.trim() ?? '',
        children,
      });
    };
    let at = from;
    let open: { from: number; to: number } | undefined;
    while (at < to) {
      const command = nextCommand(source, at, to);
      if (!command) break;
      at = command.to;
      if (command.name === 'begin') {
        const environment = environmentName(source, at);
        if (!environment) continue;
        const end = environmentEnd(source, environment.name, environment.to, to) ?? {
          from: to,
          to,
        };
        if (environment.name === 'column')
          add({ from: command.from, to: end.to }, environment.to, end.from);
        at = end.to;
      } else if (command.name === 'column') {
        if (open) add(trimRange(source, open.from, command.from), open.to, command.from);
        open = command;
      } else if (command.name === 'pause') at = this.pause(at, to);
    }
    if (open) add(trimRange(source, open.from, to), open.to, to);
    return found;
  }

  private list(
    name: string,
    from: number,
    to: number,
    level: number,
    outer: readonly StepRange[],
    items: ListItem[],
  ): void {
    const { source } = this;
    const saved = this.defaults;
    let at = from;
    let option = argument(source, at, '[', to);
    while (option) {
      const spec = option.text.trim();
      if (/^<.*>$/s.test(spec) && isOverlaySpec(spec.slice(1, -1)))
        this.defaults = spec.slice(1, -1);
      at = option.to;
      option = argument(source, at, '[', to);
    }
    this.items(at, to, level, name === 'enumerate', outer, items);
    this.defaults = saved;
  }

  private items(
    from: number,
    to: number,
    level: number,
    ordered: boolean,
    outer: readonly StepRange[],
    items: ListItem[],
  ): void {
    const { source } = this;
    let item: ListItem | undefined;
    /** Where the text of the current item still goes on. */
    let text = -1;
    const endText = (at: number): void => {
      if (item && text >= 0) {
        const range = trimRange(source, text, at);
        // An item without text gets its first one right behind `\item`.
        item.textRange = range.to > range.from ? range : { from: text, to: text };
        this.scan(text, at);
      }
      text = -1;
    };
    const endItem = (at: number): void => {
      endText(at);
      if (item)
        item.range = { from: item.range.from, to: trimRange(source, item.range.from, at).to };
      item = undefined;
    };
    let at = from;
    let depth = 0;
    while (at < to) {
      const code = source.charCodeAt(at);
      if (code === 37) at = commentEnd(source, at);
      else if (code === 123) {
        depth++;
        at++;
      } else if (code === 125) {
        depth--;
        at++;
      } else if (code !== 92) at++;
      else {
        const start = at;
        const end = controlEnd(source, at);
        const name = source.slice(at + 1, end);
        at = end;
        if (VERB_COMMANDS.has(name)) at = verbEnd(source, name, at);
        else if (name === 'item' && depth <= 0) {
          endItem(start);
          let spec = this.overlayAt(at, to);
          at = spec?.to ?? at;
          const label = argument(source, at, '[', to);
          at = label?.to ?? at;
          if (!spec) {
            spec = this.overlayAt(at, to);
            at = spec?.to ?? at;
          }
          const steps = this.steps(outer, spec?.text ?? (this.defaults || undefined));
          item = {
            range: { from: start, to },
            textRange: { from: at, to: at },
            level,
            steps,
            ordered,
            ...(label ? { label: label.text } : {}),
          };
          items.push(item);
          text = at;
        } else if (name === 'begin') {
          const environment = environmentName(source, at);
          if (!environment) continue;
          const close = environmentEnd(source, environment.name, environment.to, to) ?? {
            from: to,
            to,
          };
          if (LISTS.has(environment.name) && depth <= 0) {
            endText(start);
            const spec = this.overlayAt(environment.to, close.from);
            const steps = intersectSteps(item?.steps ?? outer, []);
            this.list(
              environment.name,
              spec?.to ?? environment.to,
              close.from,
              level + 1,
              steps,
              items,
            );
          }
          at = close.to;
        } else if (WRAPPER_COMMANDS.has(name) && depth <= 0) {
          const spec = this.overlayAt(at, to);
          const group = argument(source, spec?.to ?? at, '{', to);
          if (group && /^\s*(%[^\n]*\n\s*)*\\item(?![A-Za-z])/.test(group.text)) {
            endItem(start);
            const steps = intersectSteps(outer, spec ? this.overlays.resolve(spec.text) : []);
            this.items(group.from + 1, group.to - 1, level, ordered, steps, items);
            at = group.to;
          } else if (!group && name === 'onslide') {
            endText(start);
            this.overlays.base = spec ? this.overlays.resolve(spec.text) : [];
            at = spec?.to ?? at;
          }
        } else if (name === 'pause' && depth <= 0) {
          // The rest of the paragraph after a pause is still the text of the item.
          if (
            blankLineAt(source, at, to) ||
            /^\s*(%[^\n]*\n\s*)*\\(item|begin)(?![A-Za-z])/.test(source.slice(at, at + 400))
          ) {
            endText(start);
            at = this.pause(at, to);
          }
        }
      }
    }
    endItem(to);
  }

  /** Whether a command ends the paragraph before it. */
  private stopsParagraph(command: Command, to: number): boolean {
    const { source } = this;
    const { name } = command;
    if (name === 'begin') {
      const environment = environmentName(source, command.to);
      return environment !== undefined && startsElement(environment.name);
    }
    if (name === 'pause') {
      const next = skipSpace(source, command.to);
      if (blankLineAt(source, command.to, to)) return true;
      if (source[next] !== '\\') return false;
      const end = controlEnd(source, next);
      return this.stopsParagraph({ from: next, to: end, name: source.slice(next + 1, end) }, to);
    }
    if (name === 'onslide') {
      const spec = this.overlayAt(command.to, to);
      return source[skipSpace(source, spec?.to ?? command.to, true)] !== '{';
    }
    if (name === 'vspace' || name === 'bigskip' || name === 'medskip' || name === 'smallskip')
      return lineRest(source, this.directive(command, to), to);
    return (
      /^(par|\[|frametitle|framesubtitle|note|titlepage|maketitle|tableofcontents|column|vfill|vfil|vskip|caption|lstinputlisting|inputminted|framebreak|centering|setbeamertemplate|setbeamercolor|setbeamerfont)$/.test(
        name,
      ) || TRANSITION.test(name)
    );
  }

  private paragraphEnd(from: number, to: number): { to: number; environments: boolean } {
    const { source } = this;
    let at = from;
    let environments = false;
    while (at < to) {
      const code = source.charCodeAt(at);
      if (code === 37) {
        const end = commentEnd(source, at);
        // A line with only a comment does not end a paragraph; a blank line after it does.
        if (blankLineAt(source, at, to) && at > from) break;
        at = end;
      } else if (code === 10) {
        if (blankLineAt(source, at, to)) break;
        at++;
      } else if (code === 123) at = groupEnd(source, at, to) ?? to;
      else if (code === 36) {
        if (source[at + 1] === '$') break;
        at++;
        while (at < to && source[at] !== '$') at += source[at] === '\\' ? 2 : 1;
        at++;
      } else if (code === 92) {
        const end = controlEnd(source, at);
        const command = { from: at, to: end, name: source.slice(at + 1, end) };
        if (at > from && this.stopsParagraph(command, to)) break;
        at = end;
        if (command.name === 'begin') {
          const environment = environmentName(source, end);
          if (environment) {
            environments = true;
            at = environmentEnd(source, environment.name, environment.to, to)?.to ?? to;
          }
        } else if (VERB_COMMANDS.has(command.name)) at = verbEnd(source, command.name, at);
        else if (command.name === '(') {
          const close = source.indexOf('\\)', at);
          at = close < 0 || close >= to ? at : close + 2;
        }
      } else at++;
    }
    return { to: Math.min(at, to), environments };
  }

  private paragraph(
    from: number,
    to: number,
    outer: readonly StepRange[],
    depth: number,
    found: Draft[],
  ): number {
    const { source } = this;
    const image = this.boxed(from, to, outer, depth);
    if (image) {
      // Pictures side by side are elements of their own; a picture within text is part of the text.
      const next = this.afterSpacing(image.range.to, to);
      const alone =
        next >= to ||
        blankLineAt(source, image.range.to, to) ||
        (source[next] === '\\' &&
          (this.isBox(next, to) || this.stopsParagraph(commandAt(source, next), to)));
      if (alone) {
        found.push(image);
        return image.range.to;
      }
    }
    const end = this.paragraphEnd(from, to);
    const range = trimRange(source, from, end.to);
    if (range.to <= range.from) return Math.max(end.to, from + 1);
    // `\\` and skips at the end belong to the space between elements.
    const raw = end.environments || this.isRaw(range.from, range.to);
    const steps = this.steps(outer, undefined);
    this.scan(range.from, range.to);
    found.push({ kind: raw ? 'raw' : 'text', range, innerRange: { ...range }, steps });
    return end.to;
  }

  private afterSpacing(at: number, to: number): number {
    const { source } = this;
    for (;;) {
      const next = skipSpace(source, at, true);
      if (source[next] === '~') at = next + 1;
      else if (source[next] === '\\') {
        const command = commandAt(source, next);
        if (
          /^(hfill|hfil|hspace|quad|qquad|enspace|,|;| |\\|centering|hskip)$/.test(command.name)
        ) {
          at = command.name === 'hskip' ? definitionEnd(source, command, to) : command.to;
          if (command.name === 'hspace') at = this.directive(command, to);
          if (command.name === '\\') at = argument(source, at, '[', to)?.to ?? at;
        } else return next;
      } else return next;
      if (at >= to) return to;
    }
  }

  private isBox(at: number, to: number): boolean {
    const { name, to: end } = commandAt(this.source, at);
    if (name === 'includegraphics') return true;
    return (
      Object.hasOwn(BOXES, name) && this.hasBlock(end, Math.min(to, this.paragraphEnd(at, to).to))
    );
  }

  /** `\includegraphics`, or one picture, diagram or table inside `\resizebox` and the like. */
  private boxed(
    from: number,
    to: number,
    outer: readonly StepRange[],
    depth: number,
  ): Draft | undefined {
    const { source } = this;
    if (source[from] !== '\\') return undefined;
    const command = commandAt(source, from);
    const { name } = command;
    let at = command.to;
    if (name === 'includegraphics') {
      if (source[at] === '*') at++;
      let spec = this.overlayAt(at, to);
      at = spec?.to ?? at;
      const options = argument(source, at, '[', to);
      at = options?.to ?? at;
      if (!spec) {
        spec = this.overlayAt(at, to);
        at = spec?.to ?? at;
      }
      const file = argument(source, at, '{', to);
      if (!file) return undefined;
      const nameRange = trimRange(source, file.from + 1, file.to - 1);
      const range = { from, to: file.to };
      return {
        kind: 'image',
        range,
        innerRange: { ...range },
        steps: this.steps(outer, spec?.text),
        ...(spec ? { overlay: spec.text } : {}),
        image: {
          name: source.slice(nameRange.from, nameRange.to),
          nameRange,
          options: options?.text ?? '',
          ...(options ? { optionsRange: { from: options.from + 1, to: options.to - 1 } } : {}),
        },
      };
    }
    if (!Object.hasOwn(BOXES, name)) return undefined;
    if (source[at] === '*') at++;
    for (let count = BOXES[name] as number; count > 0; count--) {
      const option = argument(source, at, '[', to);
      const group = argument(source, option?.to ?? at, '{', to);
      if (!group) return undefined;
      at = group.to;
    }
    let option = argument(source, at, '[', to);
    while (option) {
      at = option.to;
      option = argument(source, at, '[', to);
    }
    const group = argument(source, at, '{', to);
    if (!group || !this.hasBlock(group.from + 1, group.to - 1)) return undefined;
    const before = this.overlays.counter;
    const inner = this.blocks(group.from + 1, group.to - 1, outer, depth + 1);
    const only = inner[0];
    if (inner.length === 1 && only && /^(image|tikz|table)$/.test(only.kind))
      return { ...only, range: { from, to: group.to } };
    this.overlays.counter = before;
    return undefined;
  }

  /** A paragraph that is one unknown command with its arguments, or that starts with a box or rule of TeX. */
  private isRaw(from: number, to: number): boolean {
    const { source } = this;
    if (source[from] !== '\\') return false;
    const command = commandAt(source, from);
    if (PRIMITIVES.has(command.name)) return true;
    if (isTextCommand(command.name) || command.name === 'includegraphics') return false;
    let at = command.to;
    if (source[at] === '*') at++;
    for (;;) {
      const next =
        argument(source, at, '[', to) ??
        argument(source, at, '<', to) ??
        argument(source, at, '{', to);
      if (!next) break;
      at = next.to;
    }
    return this.afterSpacing(at, to) >= to || skipSpace(source, at) >= to;
  }
}

function commandAt(source: string, at: number): Command {
  const to = controlEnd(source, at);
  return { from: at, to, name: source.slice(at + 1, to) };
}

function readNote(source: string, command: Command, to: number): SlideNote | undefined {
  let at = command.to;
  const spec = argument(source, at, '<', to);
  at = spec?.to ?? at;
  at = argument(source, at, '[', to)?.to ?? at;
  const text = argument(source, at, '{', to);
  if (!text) return undefined;
  return {
    range: { from: command.from, to: text.to },
    textRange: { from: text.from + 1, to: text.to - 1 },
  };
}

/** The offset after a definition or an assignment, with all its arguments. */
function definitionEnd(source: string, command: Command, to: number): number {
  let at = command.to;
  if (command.name === 'vskip' || command.name === 'hskip') {
    const length =
      /^\s*-?\s*(?:[\d.]*\s*(?:[a-z]{2}|\\[A-Za-z@]+)|\\[A-Za-z@]+)(?:\s*(?:plus|minus)\s*[\d.]+\s*(?:fil+|[a-z]{2}))*/.exec(
        source.slice(at, Math.min(to, at + 200)),
      );
    return at + (length?.[0].length ?? 0);
  }
  if (command.name === 'let') {
    const match = /^\s*\\[A-Za-z@]+\s*=?\s*(?:\\[A-Za-z@]+|\\?.)/.exec(source.slice(at, at + 200));
    return at + (match?.[0].length ?? 0);
  }
  if (source[at] === '*') at++;
  let braces = 0;
  while (at < to) {
    const next = skipSpace(source, at, true);
    const char = source[next];
    if (char === '{' || char === '[') {
      const end = groupEnd(source, next, to);
      if (end === undefined) return at;
      at = end;
      if (char === '{' && command.name.endsWith('def')) return at;
      if (char === '{') braces++;
    } else if (char === '\\' && braces === 0 && at === command.to) at = controlEnd(source, next);
    else if (char === '#' && command.name.endsWith('def')) at = next + 2;
    else return at;
  }
  return at;
}

function finish(drafts: readonly Draft[], prefix: string): SlideElement[] {
  return drafts.map((draft, index) => {
    const id = `${prefix}${index}`;
    const { children, ...rest } = draft;
    return { id, ...rest, ...(children ? { children: finish(children, `${id}.`) } : {}) };
  });
}

function readTheme(
  preamble: string,
): DeckTheme & { paper: readonly [number, number]; beamer: boolean } {
  const text = stripComments(preamble);
  const last = (command: string): RegExpExecArray | undefined =>
    [
      ...text.matchAll(new RegExp(`\\\\${command}\\s*(?:\\[([^\\]]*)\\])?\\s*\\{([^{}]*)\\}`, 'g')),
    ].at(-1);
  const theme = last('usetheme');
  const color = last('usecolortheme');
  const font = last('usefonttheme');
  const documentClass = /\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^{}]*)\}/.exec(text);
  const ratio = /aspectratio\s*=\s*(\d+)/.exec(documentClass?.[1] ?? '')?.[1] ?? '43';
  let paper = PAPER_SIZES[ratio];
  if (!paper) {
    // Beamer reads the other numbers as width and height of the same length, on a page 9.6 cm high.
    const number = Number(ratio);
    const unit = number < 1000 ? 10 : 100;
    const width = Math.floor(number / unit) / (number % unit);
    paper = Number.isFinite(width) && width > 0 ? [9.6 * width, 9.6] : [12.8, 9.6];
  }
  return {
    ...(theme ? { theme: (theme[2] as string).trim() } : {}),
    ...(theme?.[1] ? { themeOptions: theme[1] } : {}),
    ...(color ? { colorTheme: (color[2] as string).trim() } : {}),
    ...(font ? { fontTheme: (font[2] as string).trim() } : {}),
    paper,
    beamer: /beamer/.test(documentClass?.[2] ?? ''),
  };
}

/** Pages of a frame that steps up to `last`, given the specification of the frame itself. */
function countPages(spec: string | undefined, last: number): number {
  if (spec === undefined) return last;
  const state = new OverlayState();
  const steps = state.resolve(spec);
  let count = 0;
  for (let step = 1; step <= Math.max(last, state.last); step++) if (showsOn(steps, step)) count++;
  return count;
}

/** The deck of a document. `preamble` is that of the root document when `source` is a part of it. */
export function parseDeck(source: string, options: { preamble?: string } = {}): Deck {
  const pictures = new Map(pictureOffsets(source).map((offset, index) => [offset, index]));
  let documentStart = -1;
  for (let command = nextCommand(source, 0, source.length); command;) {
    let next = command.to;
    if (command.name === 'begin' && environmentName(source, next)?.name === 'document') {
      documentStart = command.from;
      break;
    }
    if (DEFINITIONS.has(command.name))
      next = Math.max(next, definitionEnd(source, command, source.length));
    command = nextCommand(source, next, source.length);
  }
  const preamble =
    documentStart >= 0 ? source.slice(0, documentStart) : (options.preamble ?? source);
  const { paper, beamer, ...theme } = readTheme(preamble);
  const deck: Deck = {
    isBeamer: beamer,
    documentStart,
    widthCm: paper[0],
    heightCm: paper[1],
    theme,
    metadata: {},
    sections: [],
    slides: [],
  };

  let limit = source.length;
  let section: string | undefined;
  const frame = (command: Command, environment: boolean): number => {
    const { from } = command;
    let at = command.to;
    let spec: string | undefined;
    const frameOptions: string[] = [];
    let defaults: string | undefined;
    for (;;) {
      const overlay = spec === undefined ? argument(source, at, '<', limit) : undefined;
      if (overlay && isOverlaySpec(overlay.text)) {
        spec = overlay.text;
        at = overlay.to;
        continue;
      }
      const option = argument(source, at, '[', limit);
      if (!option) break;
      const text = option.text.trim();
      if (/^<.*>$/s.test(text)) defaults = text.slice(1, -1);
      else frameOptions.push(...splitOptions(text));
      at = option.to;
    }
    let title: Slide['title'];
    let subtitle: Slide['subtitle'];
    let bodyTo: number;
    let end: number;
    if (environment) {
      const first = argument(source, at, '{', limit);
      if (first) {
        title = { text: first.text, range: { from: first.from + 1, to: first.to - 1 } };
        at = first.to;
        const second = argument(source, at, '{', limit);
        if (second) {
          subtitle = { text: second.text, range: { from: second.from + 1, to: second.to - 1 } };
          at = second.to;
        }
      }
      const close = frameEnd(source, at, limit);
      bodyTo = close.from;
      end = close.to;
    } else {
      const body = argument(source, at, '{', limit);
      if (!body) return command.to;
      at = body.from + 1;
      bodyTo = body.to - 1;
      end = body.to;
    }
    const reader = new FrameReader(source, pictures, paper, defaults);
    const index = deck.slides.length;
    const elements = finish(reader.blocks(at, bodyTo, []), `${index}/`);
    title ??= reader.title;
    subtitle ??= reader.subtitle;
    deck.slides.push({
      index,
      range: { from, to: end },
      bodyRange: { from: at, to: bodyTo },
      options: frameOptions,
      ...(title ? { title } : {}),
      ...(subtitle ? { subtitle } : {}),
      elements,
      notes: reader.notes,
      ...(reader.transition ? { transition: reader.transition } : {}),
      stepCount: countPages(spec, reader.last),
      ...(section === undefined ? {} : { section }),
      fragile: frameOptions.some((option) => /^(fragile|containsverbatim)/.test(option)),
    });
    return end;
  };

  let command = nextCommand(source, 0, source.length);
  const started = (): boolean =>
    documentStart < 0 || (command !== undefined && command.from > documentStart);
  while (command) {
    const { name } = command;
    let next = command.to;
    if (name === 'begin') {
      const environment = environmentName(source, next);
      if (environment) {
        next = environment.to;
        if (environment.name === 'frame' && started())
          next = frame({ ...command, to: environment.to }, true);
        else if (VERBATIM_ENVIRONMENTS.has(environment.name))
          next = environmentEnd(source, environment.name, next, limit)?.to ?? next;
      }
    } else if (name === 'end') {
      const environment = environmentName(source, next);
      if (environment?.name === 'document') {
        limit = command.from;
        break;
      }
    } else if (name === 'iffalse') {
      const close = source.indexOf('\\fi', next);
      if (close >= 0) next = close + 3;
    } else if (VERB_COMMANDS.has(name)) next = verbEnd(source, name, next);
    else if (DEFINITIONS.has(name))
      next = Math.max(next, definitionEnd(source, command, source.length));
    else if ((METADATA as readonly string[]).includes(name)) {
      const option = argument(source, next, '[');
      const text = argument(source, option?.to ?? next, '{');
      if (text) {
        deck.metadata[name as (typeof METADATA)[number]] = {
          text: text.text,
          range: { from: text.from + 1, to: text.to - 1 },
        };
        next = text.to;
      }
    } else if (started()) {
      if (name === 'frame') next = frame(command, false);
      else if (name === 'section') {
        const star = source[next] === '*' ? next + 1 : next;
        const spec = argument(source, star, '<');
        const option = argument(source, spec?.to ?? star, '[');
        const text = argument(source, option?.to ?? spec?.to ?? star, '{');
        if (text) {
          section = text.text;
          next = text.to;
          deck.sections.push({
            title: text.text,
            range: { from: command.from, to: text.to },
            beforeSlide: deck.slides.length,
          });
        }
      } else if (name === 'note') {
        const note = readNote(source, command, source.length);
        if (note) {
          deck.slides.at(-1)?.notes.push(note);
          next = note.range.to;
        }
      } else if (name === 'maketitle') {
        const range = { from: command.from, to: command.to };
        const index = deck.slides.length;
        deck.slides.push({
          index,
          range,
          bodyRange: { ...range },
          options: [],
          elements: [
            {
              id: `${index}/0`,
              kind: 'titlepage',
              range: { ...range },
              innerRange: { ...range },
              steps: [],
            },
          ],
          notes: [],
          stepCount: 1,
          ...(section === undefined ? {} : { section }),
          fragile: false,
        });
      }
    }
    command = nextCommand(source, next, source.length);
  }
  deck.isBeamer ||= deck.slides.length > 0;
  return deck;
}

/** Where a frame ends. One that is not closed ends before the next frame or section. */
function frameEnd(source: string, at: number, limit: number): { from: number; to: number } {
  let command = nextCommand(source, at, limit);
  while (command) {
    let next = command.to;
    if (command.name === 'begin' || command.name === 'end') {
      const environment = environmentName(source, next);
      if (environment) {
        next = environment.to;
        if (command.name === 'end') {
          if (environment.name === 'frame') return { from: command.from, to: environment.to };
          if (environment.name === 'document') break;
        } else if (environment.name === 'frame') break;
        else if (VERBATIM_ENVIRONMENTS.has(environment.name))
          next = environmentEnd(source, environment.name, next, limit)?.to ?? next;
      }
    } else if (command.name === 'section') break;
    else if (VERB_COMMANDS.has(command.name)) next = verbEnd(source, command.name, next);
    command = nextCommand(source, next, limit);
  }
  const from = command?.from ?? limit;
  return { from, to: from };
}

/** Every element of a slide with its children, parents first. */
export function flattenElements(elements: readonly SlideElement[]): SlideElement[] {
  return elements.flatMap((element) => [element, ...flattenElements(element.children ?? [])]);
}

/** The element with an id, or `undefined`. */
export function findElement(deck: Deck, id: string): SlideElement | undefined {
  const [slide, path] = id.split('/');
  let list: readonly SlideElement[] | undefined = deck.slides[Number(slide)]?.elements;
  let found: SlideElement | undefined;
  for (const part of (path ?? '').split('.')) {
    found = part === '' ? undefined : list?.[Number(part)];
    list = found?.children;
  }
  return found;
}

/** The first command of the kind that scales or frames one thing between two offsets, with its arguments. */
export function boxCommand(source: string, from: number, to: number): TextRange | undefined {
  let command = nextCommand(source, from, to);
  while (command) {
    if (Object.hasOwn(BOXES, command.name) && command.name !== 'noindent') {
      let at = source[command.to] === '*' ? command.to + 1 : command.to;
      for (;;) {
        const next = argument(source, at, '[') ?? argument(source, at, '{');
        if (!next) break;
        at = next.to;
        if (at > to) return { from: command.from, to: at };
      }
    }
    command = nextCommand(source, command.to, to);
  }
  return undefined;
}

/**
 * The paragraphs of a text element, each without the commands before it that only set or space something. Their
 * order is that of `MeasuredText.part`.
 */
export function textParts(source: string, element: SlideElement): TextRange[] {
  let { from, to } = element.innerRange;
  const open = /^\\begin\s*\{(center|flushleft|flushright)\}/.exec(source.slice(from, from + 40));
  if (open) {
    const end = environmentEnd(source, open[1] as string, from + open[0].length, to);
    from += open[0].length;
    to = end?.from ?? to;
  }
  const reader = new FrameReader(source, new Map(), [16, 9], undefined);
  return reader.blocks(from, to, []).map((draft) => draft.range);
}
