/**
 * Fonts that every presentation program has, in place of the fonts TeX uses, with the widths of their letters. The
 * widths are the advance widths of the metric compatible Helvetica and Times, in thousandths of the size, for the
 * characters 32 to 126.
 */

const SANS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const SANS_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667,
  611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556,
  278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];
const SERIF = [
  250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278, 500, 500, 500,
  500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444, 921, 722, 667, 667, 722, 611,
  556, 722, 722, 333, 389, 722, 611, 889, 722, 722, 556, 722, 667, 556, 611, 722, 722, 944, 722,
  722, 611, 333, 278, 333, 469, 500, 333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500,
  278, 778, 500, 500, 500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541,
];
const SERIF_BOLD = [
  250, 333, 555, 500, 500, 1000, 833, 278, 333, 333, 500, 570, 250, 333, 250, 278, 500, 500, 500,
  500, 500, 500, 500, 500, 500, 500, 333, 333, 570, 570, 570, 500, 930, 722, 667, 722, 722, 667,
  611, 778, 778, 389, 500, 778, 667, 944, 722, 778, 611, 778, 722, 556, 667, 722, 722, 1000, 722,
  722, 667, 333, 278, 333, 581, 500, 333, 500, 556, 444, 556, 444, 333, 500, 556, 278, 333, 556,
  278, 833, 556, 500, 556, 556, 444, 389, 333, 556, 500, 722, 500, 500, 444, 394, 220, 394, 520,
];

export interface Font {
  name: 'Arial' | 'Times New Roman' | 'Courier New';
  /** Size in this font for a size of 1 in the TeX font, so that the letters come out as wide. */
  scale: number;
  /** Above and below the baseline, as shares of the size. Their sum is the height of a line at single spacing. */
  ascent: number;
  descent: number;
}

const ARIAL = { name: 'Arial', ascent: 0.92, descent: 0.229 } as const;
const TIMES = { name: 'Times New Roman', ascent: 0.912, descent: 0.217 } as const;
const COURIER = { name: 'Courier New', ascent: 0.833, descent: 0.3 } as const;

/** The font for a family as TeX's font selection names it, for example `cmss`, `lmtt` or `FiraSans(0)`. */
export function fontFor(family: string): Font {
  const name = family.toLowerCase();
  if (/tt|mono|cour|pcr|consol|menlo|inconsol|fvm|zi4/.test(name)) {
    return { ...COURIER, scale: /^(cm|lm|ec)/.test(name) ? 0.88 : 0.95 };
  }
  // Computer Modern Sans and Latin Modern Sans are 4 percent narrower than Arial.
  if (/^(cmss|lmss|cmbr|ecss)/.test(name)) return { ...ARIAL, scale: 0.96 };
  if (
    /^(cmr|lmr|cmbx|ptm|ppl|pbk|pnc|bch|put|qtm|qpl|ec)|roman|serif(?!s)|times|garamond|libert|palat|charter|georgia|ebgar|xcharter/.test(
      name,
    ) &&
    !/sans/.test(name)
  ) {
    return { ...TIMES, scale: /^(cm|lm|ec)/.test(name) ? 1.05 : 1 };
  }
  return { ...ARIAL, scale: /helv|phv|arial|ua1/.test(name) ? 1 : 0.98 };
}

/** The advance width of the text at size 1. */
export function textWidth(text: string, font: Font['name'], bold: boolean): number {
  const table = font === 'Arial' ? (bold ? SANS_BOLD : SANS) : bold ? SERIF_BOLD : SERIF;
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    // Combining marks and invisible characters.
    if ((code >= 0x300 && code <= 0x36f) || (code >= 0x200b && code <= 0x200f) || code === 0xad)
      continue;
    if (font === 'Courier New') width += 0.6;
    else if (code >= 32 && code <= 126) width += (table[code - 32] ?? 556) / 1000;
    else if (code >= 0x1100) width += code >= 0x2e80 && code < 0x1d000 ? 1 : 0.6;
    else if (code === 0x2009 || code === 0x2005 || code === 0x2004) width += 0.25;
    else width += code === 0xa0 ? 0.278 : 0.6;
  }
  return width;
}
