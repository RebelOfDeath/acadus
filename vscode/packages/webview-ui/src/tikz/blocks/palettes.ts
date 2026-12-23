/** Which palette a picture uses, and the change that gives its block styles another one. */
import { PALETTES, type Palette, STYLES, stylesFor } from './styles';

/** A color option of a style: `fill=blue!12` or `draw={rgb,255:...}`. */
const COLOR = /(^|[,{]\s*)(fill|draw)\s*=\s*(\{[^{}]*\}|[^,{}]+)/g;

function colorsOf(definition: string): Map<string, string> {
  return new Map(
    [...definition.matchAll(COLOR)].map((match) => [match[2]!, match[3]!.replace(/\s+/g, '')]),
  );
}

/** The block style a name in a picture stands for: `module2` is a renamed `module`. */
function blockStyle(name: string): keyof typeof STYLES | undefined {
  const base = name.replace(/\d+$/, '');
  return base in STYLES ? (base as keyof typeof STYLES) : undefined;
}

/** The palette whose colors most of the block styles in `definitions` have, the first one when none has any. */
export function paletteOf(definitions: ReadonlyMap<string, string>): Palette {
  let best = PALETTES[0]!;
  let most = 0;
  for (const palette of PALETTES) {
    const styles = stylesFor(palette);
    let count = 0;
    for (const [name, definition] of definitions) {
      const known = blockStyle(name);
      if (!known) continue;
      const wanted = colorsOf(styles[known]);
      for (const [key, value] of colorsOf(definition)) if (wanted.get(key) === value) count += 1;
    }
    if (count > most) [best, most] = [palette, count];
  }
  return best;
}

/**
 * The definition with the colors of `palette`, keeping everything else the person wrote. Undefined when the name is
 * no block style or nothing changes.
 */
export function recolored(name: string, definition: string, palette: Palette): string | undefined {
  const known = blockStyle(name);
  if (!known) return undefined;
  const wanted = colorsOf(stylesFor(palette)[known]);
  const next = definition.replace(COLOR, (whole, before: string, key: string) => {
    const value = wanted.get(key);
    return value === undefined ? whole : `${before}${key}=${value}`;
  });
  return next.replace(/\s+/g, '') === definition.replace(/\s+/g, '') ? undefined : next;
}
