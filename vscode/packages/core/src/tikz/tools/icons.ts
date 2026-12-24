// Icons in a picture. Each is one scope that `iconToTikz` of the engine wrote; it is found again by that form.

export interface PlacedIcon {
  /** `set:name`. */
  icon: string;
  /** The name of the invisible node with the size of the icon. */
  name?: string;
  from: number;
  to: number;
  widthCm: number;
  heightCm: number;
  /** The coordinate of the shift, between its parentheses. The editor writes it in pt after a drag. */
  shift: { from: number; to: number; x: number; y: number; unit: '' | 'cm' | 'pt' };
  color: { from: number; to: number; text: string };
}

const ICON =
  /\\begin\{scope\}\[shift=\{\((-?[\d.]+)(cm|pt)?,\s*(-?[\d.]+)(?:cm|pt)?\)\}, color=([^\]]*?)(?:, x=1cm, y=1cm)?\] % Icon ([\w-]+:[\w-]+)[^\n]*\n([\s\S]*?)\\end\{scope\}/g;
const FRAME =
  /^\s*\\node\[[^\]]*minimum width=([\d.]+)cm, minimum height=([\d.]+)cm\] \(([^()]+)\) at \(0,0\) \{\};/;

export function findIcons(source: string, from: number, to: number): PlacedIcon[] {
  return [...source.slice(from, to).matchAll(ICON)].map((match) => {
    const start = from + match.index;
    const open = start + match[0].indexOf('shift={(') + 'shift={('.length;
    const frame = FRAME.exec(match[6]!);
    const color = start + match[0].indexOf(', color=') + ', color='.length;
    return {
      icon: match[5]!,
      ...(frame ? { name: frame[3]! } : {}),
      widthCm: Number(frame?.[1] ?? 1),
      heightCm: Number(frame?.[2] ?? 1),
      from: start,
      to: start + match[0].length,
      shift: {
        from: open,
        to: source.indexOf(')', open),
        x: Number(match[1]),
        y: Number(match[3]),
        unit: (match[2] ?? '') as '' | 'cm' | 'pt',
      },
      color: { from: color, to: color + match[4]!.length, text: match[4]! },
    };
  });
}
