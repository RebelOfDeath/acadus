import { describe, expect, it } from 'vitest';
import {
  hasOwnColors,
  iconPicture,
  pictureIcon,
  iconPreview,
  iconToTikz,
  TikzSession,
  describePicture,
  UnsupportedIcon,
} from '../src/index';

const icon = (body: string, size = 24) => ({ body, width: size, height: size });
const path = (d: string) => icon(`<path fill="currentColor" d="${d}"/>`);

/** Every coordinate of the drawing, in cm. */
const points = (tikz: string) =>
  [...tikz.matchAll(/(?<!shift=\{)\((-?[\d.]+),(-?[\d.]+)\)/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ]);

describe('iconToTikz', () => {
  it('draws a line icon with its width, caps and joins', () => {
    const tikz = iconToTikz(
      icon(
        '<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/></g>',
      ),
      { size: 2, at: { x: 1, y: -3 }, color: 'blue!60!black', name: 'bot', comment: 'Icon x:y' },
    );
    expect(tikz.split('\n')[0]).toBe(
      '\\begin{scope}[shift={(1,-3)}, color=blue!60!black] % Icon x:y',
    );
    expect(tikz).toContain('minimum width=2cm, minimum height=2cm] (bot) at (0,0) {};');
    expect(tikz).toContain(
      '\\path[draw, line width=4.74pt, line cap=round, line join=round] (0,0.333) -- (0,0.667) -- (-0.333,0.667);',
    );
    expect(tikz).toMatch(/-- cycle;\n\\end\{scope\}$/);
  });

  it('continues from the start of a closed part, and reads numbers without spaces', () => {
    // PGF loses the place after `z`, which bent logos out of shape.
    expect(points(iconToTikz(path('M2 2h4v4zm10 0l1.5.5-1-1z'), { size: 24 }))).toEqual([
      [-10, 10],
      [-6, 10],
      [-6, 6],
      [0, 10],
      [1.5, 9.5],
      [0.5, 10.5],
    ]);
  });

  it('turns arcs into curves that end where they should, also with flags written together', () => {
    const half = points(iconToTikz(path('M4 12a8 8 0 0116 0z'), { size: 24 }));
    expect(half[0]).toEqual([-8, 0]);
    expect(half[3]).toEqual([0, 8]);
    expect(half.at(-1)).toEqual([8, 0]);
  });

  it('keeps colors, transformations, opacity and the even-odd rule', () => {
    const tikz = iconToTikz(
      icon(
        '<g transform="translate(2 2) scale(2)"><path fill="#38b" fill-rule="evenodd" opacity=".5" d="M0 0h1v1H0z"/></g>',
        4,
      ),
      { size: 4 },
    );
    expect(tikz.replace(/\s+/g, ' ')).toContain(
      '\\path[fill={rgb,255:red,51;green,136;blue,187}, even odd rule, fill opacity=0.5] (0,0) -- (2,0) -- (2,-2) -- (0,-2) -- cycle;',
    );
    expect(hasOwnColors(icon('<path fill="#fff" d="M0 0h1"/>'))).toBe(true);
    expect(hasOwnColors(path('M0 0h1'))).toBe(false);
  });

  it.each([
    ['a gradient', '<defs><linearGradient id="a"/></defs><path fill="url(#a)" d="M0 0h1"/>'],
    ['a script', '<script>alert(1)</script>'],
    ['an event', '<path onload="x()" d="M0 0h1"/>'],
    ['an animation', '<path d="M0 0h1"><animate attributeName="d"/></path>'],
    ['text around the shapes', '<path d="M0 0h1"/>}\\input{x}'],
    ['a color that is no color', '<path fill="red}\\input{x}" d="M0 0h1"/>'],
    ['a broken path', '<path d="M0 0 L nonsense"/>'],
    ['nothing', ''],
  ])('refuses %s', (_, body) => {
    expect(() => iconToTikz(icon(body))).toThrow(UnsupportedIcon);
  });

  it('refuses a drawing too long for the source of a paper', () => {
    expect(() => iconToTikz(path(`M0 0${'l1 1-1-1'.repeat(3000)}`))).toThrow('too many points');
  });

  it('shows a preview only of shapes it understands', () => {
    expect(decodeURIComponent(iconPreview(path('M0 0h1'), '#123456'))).toContain('fill="#123456"');
    expect(() => iconPreview(icon('<image href="https://example.org/a.png"/>'))).toThrow();
  });

  it('is read by the engine at its size and place', async () => {
    const tikz = iconToTikz(path('M0 0h24v24H0z'), { size: 1, at: { x: 3, y: 2 }, name: 'square' });
    const source = `\\begin{tikzpicture}\n${tikz}\n\\draw[->] (0,2) -- (square);\n\\end{tikzpicture}\n`;
    const snapshot = await new TikzSession().update({ source });
    expect(snapshot.diagnostics).toEqual([]);
    const shape = describePicture(snapshot).elements.find((e) => e.kind === 'shape')!;
    expect(shape.box.minX / 28.45).toBeCloseTo(2.5, 1);
    expect(shape.box.maxY / 28.45).toBeCloseTo(2.5, 1);
  });
});

describe('iconPicture', () => {
  const picture = iconPicture(path('M2 2h4v4H2z'), {
    size: 1.2,
    color: 'red!50!black',
    comment: 'Icon lucide:x (Lucide, ISC license)',
  });

  it('is a picture as large as the frame of the icon, and is found again', () => {
    expect(picture).toMatch(/^\\begin\{tikzpicture\}\n {2}\\begin\{scope\}/);
    expect(picture).toContain('minimum width=1.2cm, minimum height=1.2cm] (icon)');
    expect(pictureIcon(picture)).toEqual({ icon: 'lucide:x', color: 'red!50!black' });
  });

  it('is told from a diagram that has an icon among other things', () => {
    expect(pictureIcon('\\begin{tikzpicture}\n\\node {A};\n\\end{tikzpicture}')).toBeUndefined();
    const more = picture.replace(/\\end\{tikzpicture\}$/, '  \\node {A};\n\\end{tikzpicture}');
    expect(pictureIcon(more)).toBeUndefined();
    const scope = picture.split('\n').slice(1, -1).join('\n');
    const two = `\\begin{tikzpicture}\n${scope}\n${scope}\n\\end{tikzpicture}`;
    expect(pictureIcon(two)).toBeUndefined();
  });
});
