import { stripComments } from './tex';

/** A width of the paper's layout, offered as a guide on the canvas. */
export interface PaperWidth {
  readonly label: string;
  readonly widthPt: number;
}

const inches = (value: number): number => Math.round(value * 72.27 * 100) / 100;

const oneColumn = (text: number): PaperWidth[] => [{ label: 'Text width', widthPt: text }];
const twoColumns = (column: number, text: number): PaperWidth[] => [
  { label: 'Column width', widthPt: column },
  { label: 'Text width', widthPt: text },
];

/**
 * The widths of common venue styles and classes, read from a preamble. Empty when the layout is not one of
 * these, or when the preamble changes it with `geometry`.
 */
export function paperWidths(preamble: string): PaperWidth[] {
  const text = stripComments(preamble);
  if (/\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\bgeometry\b/.test(text)) return [];
  const packages = [...text.matchAll(/\\usepackage\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)]
    .flatMap((m) => (m[1] as string).split(','))
    .map((name) => name.trim());
  const used = (pattern: RegExp): boolean => packages.some((name) => pattern.test(name));

  if (used(/^(neurips|nips)_?\d*$/)) return oneColumn(inches(5.5));
  if (used(/^iclr\d{4}(_conference)?$/)) return oneColumn(inches(5.5));
  if (used(/^icml\d{4}$/)) return twoColumns(inches(3.25), inches(6.75));
  if (used(/^aaai\d*$/)) return twoColumns(inches(3.3), inches(7));
  if (used(/^(acl|naaclhlt|emnlp)(\d{4})?$/)) return twoColumns(inches(3.25), inches(6.75));

  const match = /\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/.exec(text);
  if (!match) return [];
  const options = (match[1] ?? '').split(',').map((o) => o.trim());
  switch ((match[2] ?? '').trim()) {
    case 'IEEEtran':
      // The conference and 10 pt journal layouts on US letter.
      return options.includes('onecolumn') ? [] : twoColumns(252, 516);
    case 'acmart':
      if (options.includes('sigconf') || options.includes('sigplan'))
        return twoColumns(241.15, 506.3);
      return options.includes('acmsmall') ? oneColumn(395.82) : [];
    case 'llncs':
      return oneColumn(347.12);
    default:
      return [];
  }
}
