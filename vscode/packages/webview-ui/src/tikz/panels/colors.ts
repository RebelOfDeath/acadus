/** The colors xcolor defines by default, as the engine draws them. */
export const XCOLORS: Readonly<Record<string, string>> = {
  black: '#000000',
  darkgray: '#404040',
  gray: '#808080',
  lightgray: '#bfbfbf',
  white: '#ffffff',
  red: '#ff0000',
  green: '#00ff00',
  blue: '#0000ff',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  yellow: '#ffff00',
  lime: '#bfff00',
  olive: '#808000',
  orange: '#ff8000',
  pink: '#ffbfbf',
  violet: '#800080',
  purple: '#bf0040',
  teal: '#008080',
  brown: '#bf8040',
};

type Rgb = [number, number, number];

function fromHex(hex: string): Rgb | undefined {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return match
    ? [parseInt(match[1]!, 16), parseInt(match[2]!, 16), parseInt(match[3]!, 16)]
    : undefined;
}

function toHex(rgb: Rgb): string {
  return `#${rgb.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;
}

/** `#rrggbb` of a color written as TikZ writes it, or undefined when it cannot be told. */
export function colorHex(
  spec: string,
  documentColors: ReadonlyMap<string, string> = new Map(),
): string | undefined {
  const text = spec.trim().replace(/^\{(.*)\}$/, '$1');
  if (text.startsWith('#')) return fromHex(text) ? text.toLowerCase() : undefined;
  const custom = /^rgb,255:red,([\d.]+);green,([\d.]+);blue,([\d.]+)$/.exec(text);
  if (custom) return toHex([Number(custom[1]), Number(custom[2]), Number(custom[3])]);
  // name!p!other!q!third: each step mixes p percent of what is before with the next color, white when left out.
  const [first, ...rest] = text.split('!');
  const named = (name: string): Rgb | undefined =>
    fromHex(documentColors.get(name) ?? XCOLORS[name] ?? '');
  let current = named(first!);
  for (let i = 0; current && i < rest.length; i += 2) {
    const share = Number(rest[i]) / 100;
    const other = named(rest[i + 1] ?? 'white');
    if (!other || !Number.isFinite(share)) return undefined;
    current = current.map((part, k) => part * share + other[k]! * (1 - share)) as Rgb;
  }
  return current ? toHex(current) : undefined;
}

/** A custom color in the notation xcolor reads inside a TikZ option. */
export function rgbSpec(hex: string): string | undefined {
  const rgb = fromHex(hex);
  return rgb ? `{rgb,255:red,${rgb[0]};green,${rgb[1]};blue,${rgb[2]}}` : undefined;
}

/** The base color and percentage of a simple mix such as `blue!20`, for the mix control. */
export function splitMix(spec: string): { base: string; percent: number } | undefined {
  const match = /^([A-Za-z][\w-]*)(?:!(\d{1,3}))?$/.exec(spec.trim());
  if (!match) return undefined;
  return { base: match[1]!, percent: match[2] === undefined ? 100 : Number(match[2]) };
}

export function joinMix(base: string, percent: number): string {
  return percent >= 100 ? base : `${base}!${Math.max(0, Math.round(percent))}`;
}
