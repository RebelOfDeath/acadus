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

/** The definition without spaces and outer braces, with its colors blanked: what the library wrote but for them. */
function shape(definition: string): string {
  return definition
    .trim()
    .replace(/^\{([\s\S]*)\}$/, '$1')
    .replace(COLOR, '$1$2=?')
    .replace(/\s+/g, '');
}

/** Whether palettes give this style different colors, so that choosing one is about it. */
function varies(known: keyof typeof STYLES): boolean {
  return new Set(PALETTES.map((palette) => stylesFor(palette)[known])).size > 1;
}

const written = (known: keyof typeof STYLES, definition: string) =>
  shape(definition) === shape(STYLES[known]);

/** The styles that have the name of a block style but not its form, so a palette leaves them alone. */
export function keptStyles(definitions: ReadonlyMap<string, string>): string[] {
  return [...definitions].flatMap(([name, definition]) => {
    const known = blockStyle(name);
    return known && varies(known) && !written(known, definition) ? [name] : [];
  });
}

/**
 * The definition with the colors of `palette`. Undefined when the style is not one the library wrote, whatever its
 * name, or when nothing changes.
 */
export function recolored(name: string, definition: string, palette: Palette): string | undefined {
  const known = blockStyle(name);
  if (!known || !written(known, definition)) return undefined;
  const wanted = colorsOf(stylesFor(palette)[known]);
  const next = definition.replace(COLOR, (whole, before: string, key: string) => {
    const value = wanted.get(key);
    return value === undefined ? whole : `${before}${key}=${value}`;
  });
  return next.replace(/\s+/g, '') === definition.replace(/\s+/g, '') ? undefined : next;
}
