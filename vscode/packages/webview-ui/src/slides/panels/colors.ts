import type { Store } from '../store';

/** The colors that the deck names itself, for the color fields. */
export function deckColors(store: Store): Map<string, string> {
  const colors = new Map<string, string>();
  const preamble = store.state.text?.preamble ?? '';
  const known = store.scene().view?.colors ?? {};
  for (const match of preamble.matchAll(
    /\\(?:definecolor|colorlet|providecolor)\s*\{([^{}]+)\}/g,
  )) {
    const hex = known[match[1]!] ?? definition(preamble, match.index);
    if (hex) colors.set(match[1]!, hex);
  }
  for (const name of ['structure', 'alert']) if (known[name]) colors.set(name, known[name]);
  return colors;
}

function definition(text: string, at: number): string | undefined {
  const match = /^\\definecolor\s*\{[^{}]*\}\s*\{(HTML|RGB|rgb)\}\s*\{([^{}]*)\}/.exec(
    text.slice(at, at + 200),
  );
  if (!match) return undefined;
  if (match[1] === 'HTML') return `#${match[2]!.trim().toLowerCase()}`;
  const parts = match[2]!.split(',').map((part) => Number(part) * (match[1] === 'rgb' ? 255 : 1));
  if (parts.length !== 3 || parts.some((part) => !(part >= 0 && part <= 255))) return undefined;
  return `#${parts.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;
}

/** A color of the text as the color field writes it. */
export function specOf(color: string | undefined): string {
  const hex = /^HTML:([0-9a-f]{6})$/i.exec(color ?? '');
  if (!hex) return color ?? '';
  const n = parseInt(hex[1]!, 16);
  return `{rgb,255:red,${n >> 16};green,${(n >> 8) & 255};blue,${n & 255}}`;
}

/** The reverse: `\textcolor` takes the TikZ notation too, but `HTML` is what people write. */
export function latexColor(spec: string): string {
  const parts = /red,\s*(\d+)\s*;\s*green,\s*(\d+)\s*;\s*blue,\s*(\d+)/.exec(spec);
  if (!parts) return spec;
  return `HTML:${parts
    .slice(1)
    .map((part) => Number(part).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}
