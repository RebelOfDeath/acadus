/** Text at measured places as the paragraphs of a text box. */

import { textSizePt, type TextRun } from '../text';
import type { TextStyle } from '../types';
import { type Font, fontFor, textWidth } from './fonts';
import type { Relationships } from './opc';
import { EMU_PER_CM, type Frame, type Look, solidFill } from './skeleton';
import { attributes, escapeText } from './xml';

/** TeX's points in a centimeter. */
const POINTS_PER_CM = 72.27 / 2.54;
/** Distance of two lines in Beamer's fonts, as a share of the size. */
const LEADING = 1.23;
/** Programs differ a little in how wide they set a line, so a line has to have this much room. */
const SAFETY = 1.02;

/** How lengths on the Beamer page become lengths on the slide. */
export class Scale {
  constructor(readonly factor: number) {}

  emu(cm: number): number {
    return Math.round(cm * this.factor * EMU_PER_CM);
  }

  /** TeX points as hundredths of a PowerPoint point, on a tenth of a point. */
  size(texPoints: number): number {
    const size = Math.round((texPoints * this.factor * 72 * 10) / 72.27) * 10;
    return Math.min(400000, Math.max(100, size));
  }

  frame(box: { x: number; y: number; width: number; height: number }): Frame {
    return {
      x: this.emu(box.x),
      y: this.emu(box.y),
      width: Math.max(1, this.emu(box.width)),
      height: Math.max(1, this.emu(box.height)),
    };
  }
}

export type Bullet =
  | { char: string; color: string; percent?: number }
  | { numbering: string; startAt: number; color: string };

/** One item or paragraph. Its runs can hold more paragraphs, which have no bullet of their own. */
export interface TextPart {
  runs: TextRun[];
  /** Left edge of the text in cm, without the bullet. */
  x: number;
  baseline: number;
  lineWidth: number;
  /** How many lines TeX can have set, from the room below the first one. */
  maxLines: number;
  style: TextStyle;
  align?: 'left' | 'center' | 'right';
  bullet?: Bullet;
  /** Distance from the left edge of the bullet to the text. */
  hang: number;
  level: number;
}

export interface TextContext {
  scale: Scale;
  look: Look;
  relationships: Relationships;
  /** What a color name of the theme looks like. */
  namedColor(name: string): string | undefined;
  /** Points that the class option asks for, 11 by default. */
  classSize: number;
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const LTR = /[A-Za-z\u00c0-\u024f\u0370-\u052f\u3040-\u9fff]/;

/** Whether the first letter with a direction runs from right to left. */
export function isRightToLeft(text: string): boolean {
  for (const char of text) {
    if (RTL.test(char)) return true;
    if (LTR.test(char)) return false;
  }
  return false;
}

/** The language that spelling uses, and that programs choose a font for complex scripts by. */
function language(text: string): string {
  if (/[\u0590-\u05ff\ufb1d-\ufb4f]/.test(text)) return 'he-IL';
  return RTL.test(text) ? 'ar-SA' : 'en-US';
}

/** Addresses a presentation may open. */
export function safeLink(url: string): string | undefined {
  const text = url.trim();
  if (!/^(https?:\/\/|mailto:)[^\s<>"\\^`{|}]+$/i.test(text)) return undefined;
  // A percent sign that starts no escape makes the address invalid, and PowerPoint then repairs the file.
  return text.replace(/%(?![0-9a-f]{2})/gi, '%25').replace(/[^\x20-\x7e]/gu, encodeURIComponent);
}

/** The runs cut at every occurrence of `mark`. */
function split(runs: readonly TextRun[], mark: string): TextRun[][] {
  const lines: TextRun[][] = [[]];
  for (const run of runs) {
    run.text.split(mark).forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (text !== '') lines.at(-1)?.push({ ...run, text });
    });
  }
  return lines;
}

interface RunLook {
  size: number;
  font: Font;
  bold: boolean;
}

function runLook(run: TextRun, style: TextStyle, classSize: number): RunLook {
  const base = fontFor(style.family);
  const font = run.monospace ? fontFor('cmtt') : base;
  const points = run.sizePt ?? (run.size ? textSizePt(run.size, classSize) : style.sizePt);
  return { size: points * font.scale, font, bold: run.bold ?? style.bold };
}

/** Lines that a paragraph takes when it is broken at spaces, in a width in TeX points. */
function countLines(
  runs: readonly TextRun[],
  style: TextStyle,
  classSize: number,
  width: number,
  shrink: number,
): number {
  let lines = 0;
  for (const line of split(runs, '\n')) {
    lines++;
    let at = 0;
    let word = 0;
    let space = 0;
    const place = () => {
      if (at > 0 && at + space + word > width) {
        lines++;
        at = word;
      } else at += space + word;
      word = 0;
      space = 0;
    };
    for (const run of line) {
      const { size, font, bold } = runLook(run, style, classSize);
      const factor = size * shrink * SAFETY * (run.vertical ? 0.66 : 1);
      for (const piece of run.text.split(/([ \u2002-\u2005\u2009]+)/)) {
        const advance = textWidth(piece, font.name, bold) * factor;
        if (/^[ \u2002-\u2005\u2009]/.test(piece)) {
          place();
          space = advance;
        } else word += advance;
      }
    }
    place();
  }
  return lines;
}

function runXml(
  run: TextRun,
  style: TextStyle,
  shrink: number,
  context: TextContext,
  defaults: { color: string; font: string },
): string {
  const { size, font, bold } = runLook(run, style, context.classSize);
  const named = run.colorName === undefined ? undefined : context.namedColor(run.colorName);
  const color = run.color ?? named ?? style.color;
  const link = run.link === undefined ? undefined : safeLink(run.link);
  const face =
    font.name === defaults.font
      ? ''
      : `<a:latin typeface="${font.name}"/><a:cs typeface="${font.name}"/>`;
  // Without the extension PowerPoint draws a link in the link color of the theme, whatever the run says.
  const click =
    link === undefined
      ? ''
      : `<a:hlinkClick r:id="${context.relationships.link(link)}"><a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}">` +
        '<ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/>' +
        '</a:ext></a:extLst></a:hlinkClick>';
  const properties =
    attributes({
      lang: language(run.text),
      sz: context.scale.size(size * shrink),
      b: bold ? 1 : 0,
      i: (run.italic ?? style.italic) ? 1 : undefined,
      u: run.underline ? 'sng' : undefined,
      strike: run.strike ? 'sngStrike' : undefined,
      cap: run.smallCaps ? 'small' : undefined,
      baseline: run.vertical === undefined ? undefined : run.vertical === 'super' ? 30000 : -25000,
    }) + ' dirty="0"';
  const fill = color.toLowerCase() === defaults.color.toLowerCase() ? '' : solidFill(color);
  const content = `<a:rPr${properties}>${fill}${face}${click}</a:rPr><a:t>${escapeText(run.text)}</a:t>`;
  return run.slideNumber
    ? `<a:fld id="{ACAD0005-0000-4000-9000-000000000001}" type="slidenum">${content}</a:fld>`
    : `<a:r>${content}</a:r>`;
}

function bulletXml(bullet: Bullet | undefined): string {
  if (bullet === undefined) return '<a:buNone/>';
  const color = `<a:buClr>${solidFill(bullet.color).replace(/<\/?a:solidFill>/g, '')}</a:buClr>`;
  if ('numbering' in bullet) {
    const start = bullet.startAt === 1 ? '' : ` startAt="${bullet.startAt}"`;
    return `${color}<a:buFont typeface="+mj-lt"/><a:buAutoNum type="${bullet.numbering}"${start}/>`;
  }
  const size = bullet.percent === undefined ? '' : `<a:buSzPct val="${bullet.percent * 1000}"/>`;
  return `${color}${size}<a:buFont typeface="Arial"/><a:buChar${attributes({ char: bullet.char })}/>`;
}

export interface LaidOutText {
  /** Place of the text without insets, in cm. */
  box: { x: number; y: number; width: number; height: number };
  /** The `a:p` elements. */
  xml: string;
  /** First and last paragraph of each part. */
  paragraphs: [number, number][];
}

/**
 * Puts the parts, which follow each other from top to bottom, into one text box. The first baselines of all parts
 * come to the measured places through the space before each paragraph, and no part takes more lines than it did in
 * TeX as long as a moderately smaller size can prevent that.
 */
export function layOutText(
  parts: readonly TextPart[],
  context: TextContext,
  defaults: { color: string; font: string } = {
    color: context.look.text,
    font: context.look.font,
  },
): LaidOutText {
  const first = parts[0];
  if (first === undefined) throw new Error('A text box needs a part.');
  const left = Math.min(...parts.map(({ x, hang }) => x - hang));
  const right = Math.max(...parts.map(({ x, lineWidth }) => x + lineWidth));
  const { scale } = context;
  let xml = '';
  let count = 0;
  const paragraphs: [number, number][] = [];
  /** Below the last line of what came before. */
  let bottom = 0;
  let top = 0;

  parts.forEach((part, index) => {
    const pieces = split(part.runs, '\u2029');
    const width = (right - part.x) * POINTS_PER_CM;
    const lines = (shrink: number) =>
      pieces.map((piece) => countLines(piece, part.style, context.classSize, width, shrink));
    const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
    const allowed = Math.max(part.maxLines, sum(pieces.map((piece) => split(piece, '\n').length)));
    let shrink = 1;
    while (shrink > 0.8 && sum(lines(shrink)) > allowed) shrink -= 0.02;
    const counted = lines(shrink);

    const looks = part.runs.map((run) => runLook(run, part.style, context.classSize));
    const base = fontFor(part.style.family);
    const size =
      Math.max(
        part.runs.length ? 0 : part.style.sizePt * base.scale,
        ...looks.map((look) => look.size),
      ) * shrink;
    const natural = (size * (base.ascent + base.descent)) / POINTS_PER_CM;
    const ascent = (size * base.ascent) / POINTS_PER_CM;
    const texLine = (part.style.sizePt * LEADING) / POINTS_PER_CM;
    const spacing = Math.min(1.5, Math.max(0.8, texLine / natural));
    if (index === 0) {
      // Wider line spacing also moves the first line down.
      top = part.baseline - ascent - ((counted[0] ?? 1) > 1 ? natural * (spacing - 1) : 0);
      bottom = top;
    }
    const from = count;
    pieces.forEach((piece, at) => {
      const several = (counted[at] ?? 1) > 1;
      const height = natural * (several ? spacing : 1);
      const start = at === 0 ? part.baseline - ascent - (height - natural) : bottom + natural * 0.2;
      const before = count === 0 ? 0 : Math.max(0, start - bottom);
      bottom = (count === 0 ? top : bottom + before) + height * (counted[at] ?? 1);
      const text = piece.map((run) => run.text).join('');
      const rtl = isRightToLeft(text);
      const align = part.align ?? 'left';
      const algn =
        align === 'center'
          ? 'ctr'
          : align === 'right' || (rtl && part.align === undefined)
            ? 'r'
            : 'l';
      const properties =
        `<a:pPr${attributes({
          marL: scale.emu(part.x - left),
          lvl: part.level > 0 ? Math.min(part.level, 8) : undefined,
          indent: at === 0 && part.hang > 0 ? -scale.emu(part.hang) : 0,
          algn,
          rtl: rtl ? 1 : undefined,
        })}>` +
        (several
          ? `<a:lnSpc><a:spcPct val="${Math.round(spacing * 100) * 1000}"/></a:lnSpc>`
          : '') +
        `<a:spcBef><a:spcPts val="${Math.min(158400, Math.round((before * POINTS_PER_CM * scale.factor * 7200) / 72.27))}"/></a:spcBef>` +
        `${bulletXml(at === 0 ? part.bullet : undefined)}</a:pPr>`;
      const breakXml = `<a:br><a:rPr sz="${scale.size(size)}"/></a:br>`;
      const content = split(piece, '\n')
        .map((line) =>
          line.map((run) => runXml(run, part.style, shrink, context, defaults)).join(''),
        )
        .join(breakXml);
      const end = text === '' ? `<a:endParaRPr lang="en-US" sz="${scale.size(size)}"/>` : '';
      xml += `<a:p>${properties}${content}${end}</a:p>`;
      count++;
    });
    paragraphs.push([from, count - 1]);
  });
  return {
    box: { x: left, y: top, width: right - left, height: bottom - top },
    xml,
    paragraphs,
  };
}
