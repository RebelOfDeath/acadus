/** Which steps something shows on, and overlay specifications inside text. */

import { argument, controlEnd } from '../tex';
import type { StepRange } from '../types';

export function showsAt(steps: readonly StepRange[], step: number): boolean {
  return (
    steps.length === 0 ||
    steps.some(({ from, to }) => step >= from && (to === undefined || step <= to))
  );
}

/** Commands whose effect on the text depends on a specification after them. */
const COMMANDS =
  /^(alert|only|uncover|visible|invisible|onslide|alt|temporal|textbf|textit|textrm|textsf|texttt|emph|textcolor|color|structure|hyperlink|href)$/;

/** Whether the look of the text itself changes between steps. */
export function changesInside(latex: string): boolean {
  if (/\\pause(?![a-zA-Z])/.test(latex)) return true;
  for (const match of latex.matchAll(/\\([a-zA-Z]+)\s*</g)) {
    if (COMMANDS.test(match[1] ?? '')) return true;
  }
  return false;
}

/** Whether a specification such as `2-3,5` holds at a step. `undefined` for one that depends on what came before. */
function holds(specification: string, step: number): boolean | undefined {
  // Only the part for the presentation itself counts, not the one for a handout.
  const text = specification.includes('|')
    ? (specification
        .split('|')
        .find((mode) => !/^\s*(handout|trans|article|second)\s*:/.test(mode)) ?? '')
    : specification;
  const ranges = text.replace(/^\s*(beamer|presentation)\s*:/, '').split(',');
  let shown = false;
  for (const range of ranges) {
    const match = /^\s*(\d*)\s*(-?)\s*(\d*)\s*$/.exec(range);
    if (!match || (match[1] === '' && match[3] === '')) return undefined;
    const from = Number(match[1] || '1');
    const to = match[2] === '' ? from : match[3] === '' ? Infinity : Number(match[3]);
    if (step >= from && step <= to) shown = true;
  }
  return shown;
}

/**
 * The text as it is at one step, without its overlay specifications. `undefined` when that cannot be known here, or
 * when the text keeps an empty place for what is hidden.
 */
export function textAtStep(latex: string, step: number): string | undefined {
  let out = '';
  let kept = 0;
  for (let at = 0; at < latex.length;) {
    if (latex[at] !== '\\') {
      at++;
      continue;
    }
    const to = controlEnd(latex, at);
    const name = latex.slice(at + 1, to);
    if (name === 'pause') return undefined;
    const overlay = COMMANDS.test(name) ? argument(latex, to, '<') : undefined;
    if (!overlay) {
      at = to;
      continue;
    }
    const shown = holds(overlay.text, step);
    if (shown === undefined) return undefined;
    out += latex.slice(kept, at);
    if (name === 'only' || name === 'alt') {
      const first = argument(latex, overlay.to, '{');
      const second = name === 'alt' && first ? argument(latex, first.to, '{') : undefined;
      if (!first || (name === 'alt' && !second)) return undefined;
      const inner = textAtStep((shown ? first : second)?.text ?? '', step);
      if (inner === undefined) return undefined;
      out += inner;
      kept = at = (second ?? first).to;
    } else if (/^(uncover|visible|onslide|invisible|temporal)$/.test(name)) {
      const inner = argument(latex, overlay.to, '{');
      if (name === 'temporal' || !inner || shown === (name === 'invisible')) return undefined;
      const text = textAtStep(inner.text, step);
      if (text === undefined) return undefined;
      out += text;
      kept = at = inner.to;
    } else {
      // A change of style: the command stays without its specification, or only its text does.
      if (shown) out += `\\${name}`;
      else if (name === 'textcolor' || name === 'color') {
        const model = argument(latex, overlay.to, '[');
        const color = argument(latex, model?.to ?? overlay.to, '{');
        if (!color) return undefined;
        kept = at = color.to;
        continue;
      }
      kept = at = overlay.to;
    }
  }
  return out + latex.slice(kept);
}
