import { describe, expect, it } from 'vitest';
import {
  collectDefinitions,
  externalReference,
  findTikzPictures,
  graphicsNames,
  graphicsPaths,
  keepLines,
  naturalSize,
  paperWidths,
  sanitizeImageName,
  sniffImage,
  texProblems,
} from '../../src/tikz';

const bytes = (text: string): Uint8Array => Buffer.from(text, 'latin1');

/** A PNG header with the given size, and a pHYs chunk when `dpi` is given. */
function png(width: number, height: number, dpi?: number): Buffer {
  const chunk = (type: string, body: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    return Buffer.concat([length, Buffer.from(type), body, Buffer.alloc(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  const parts = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header)];
  if (dpi !== undefined) {
    const body = Buffer.alloc(9);
    body.writeUInt32BE(Math.round(dpi / 0.0254));
    body.writeUInt32BE(Math.round(dpi / 0.0254), 4);
    body[8] = 1;
    parts.push(chunk('pHYs', body));
  }
  return Buffer.concat(parts);
}

describe('pictures of a document', () => {
  it('counts outermost pictures and skips comments, verbatim text and templates', () => {
    const source = [
      '% \\begin{tikzpicture}',
      '\\begin{verbatim}\\begin{tikzpicture}\\end{verbatim}',
      '\\verb|\\begin{tikzpicture}|',
      '\\newcommand{\\t}[1]{\\begin{tikzpicture}\\node{#1};\\end{tikzpicture}}',
      '\\begin{tikzpicture}',
      '\\node {\\begin{tikzpicture}\\end{tikzpicture}};',
      '\\end{tikzpicture}',
      '\\begin{tikzpicture}\\end{tikzpicture}',
    ].join('\n');
    expect(findTikzPictures(source).map((p) => [p.index, p.startLine, p.endLine])).toEqual([
      // As in the engine, the first `\end` closes a picture nested in a node.
      [0, 5, 6],
      [1, 8, 8],
    ]);
  });

  it('collects top level definitions, whole, and not those of pictures', () => {
    const source = [
      '\\newcommand{\\a}[1]{x {#1} y}',
      '\\def\\b#1{#1}',
      '{\\def\\local{1}}',
      '\\tikzset{box/.style={draw, % }',
      '  fill=red}}',
      '\\tikzstyle{old} = [draw]',
      '\\definecolor{c}{HTML}{000000}\\colorlet{d}{c!50}',
      '\\begin{tikzpicture}\\tikzset{inner/.style={}}\\end{tikzpicture}',
      '% \\def\\commented{}',
    ].join('\n');
    const found = collectDefinitions(source, findTikzPictures(source)).map((d) => d.text);
    expect(found).toEqual([
      '\\newcommand{\\a}[1]{x {#1} y}',
      '\\def\\b#1{#1}',
      '\\tikzset{box/.style={draw, % }\n  fill=red}}',
      '\\tikzstyle{old} = [draw]',
      '\\definecolor{c}{HTML}{000000}',
      '\\colorlet{d}{c!50}',
    ]);
  });

  it('keeps line numbers when it keeps only some text', () => {
    const source = 'a\nb\\def\\x{1}c\nd\ne';
    const at = source.indexOf('\\def');
    const kept = keepLines(source, [
      { from: at, to: at + '\\def\\x{1}'.length },
      { from: source.indexOf('d\ne'), to: source.length },
    ]);
    expect(kept).toBe('%\n\\def\\x{1}\nd\ne');
  });

  it('reads graphics names and \\graphicspath', () => {
    const source =
      '\\graphicspath{{a/}{b}}\n\\includegraphics[width=2cm]{x y} % \\includegraphics{no}\n\\pgfimage{z}';
    expect(graphicsNames(source)).toEqual(['x y', 'z']);
    expect(graphicsPaths(source)).toEqual(['a/', 'b/']);
  });
});

describe('paper widths', () => {
  it('knows the venue styles and classes, and says nothing otherwise', () => {
    expect(paperWidths('\\documentclass{article}\\usepackage{neurips_2026}')).toEqual([
      { label: 'Text width', widthPt: 397.48 },
    ]);
    expect(paperWidths('\\documentclass{article}\\usepackage{icml2026}')).toHaveLength(2);
    expect(paperWidths('\\documentclass[conference]{IEEEtran}')[0]).toEqual({
      label: 'Column width',
      widthPt: 252,
    });
    expect(paperWidths('\\documentclass[sigconf]{acmart}')).toHaveLength(2);
    expect(paperWidths('\\documentclass{article}')).toEqual([]);
    expect(paperWidths('\\usepackage{neurips_2026}\\usepackage[margin=1in]{geometry}')).toEqual([]);
  });
});

describe('images', () => {
  it('judges by content and reads the natural size TeX uses', () => {
    expect(sniffImage(png(1, 1))).toBe('png');
    expect(sniffImage(bytes('<?xml version="1.0"?>\n<!-- c --><svg xmlns="x"/>'))).toBe('svg');
    expect(sniffImage(bytes('<html><svg/></html>'))).toBeUndefined();
    expect(sniffImage(bytes('GIF89a'))).toBeUndefined();
    expect(naturalSize('png', png(72, 36))?.widthPt).toBeCloseTo(72.27, 2);
    expect(naturalSize('png', png(300, 150, 300))?.widthPt).toBeCloseTo(72.27, 1);
    expect(naturalSize('pdf', bytes('%PDF-1.5 /MediaBox [0 0 144 72]'))?.widthPt).toBeCloseTo(
      144.54,
    );
    expect(naturalSize('eps', bytes('%!PS\n%%BoundingBox: 0 0 72 72'))?.heightPt).toBeCloseTo(
      72.27,
    );
    const jpg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 2, 1, 0, 144, 0, 144, 0, 0, 0xff, 0xc0,
      0, 11, 8, 0, 72, 0, 144, 1, 1, 0x11, 0,
    ]);
    expect(naturalSize('jpg', jpg)).toEqual({ widthPt: 72.27, heightPt: 36.135 });
  });

  it('finds what an SVG would read from elsewhere', () => {
    expect(
      externalReference('<svg><use href="#a"/><image href="data:image/png;base64,x"/></svg>'),
    ).toBeUndefined();
    expect(externalReference('<svg><a href="https://x.org"><rect/></a></svg>')).toBeUndefined();
    expect(externalReference('<svg><image xlink:href="/etc/passwd"/></svg>')).toBe('/etc/passwd');
    expect(externalReference('<svg><style>@import "http://x/y.css";</style></svg>')).toBe(
      'http://x/y.css',
    );
    expect(externalReference('<svg><rect fill="url(http://x/p)"/></svg>')).toBe('http://x/p');
    expect(externalReference('<!DOCTYPE svg [<!ENTITY a SYSTEM "f">]><svg/>')).toBeDefined();
  });

  it('makes names TeX can read', () => {
    expect(sanitizeImageName('../../My Figure (final).v2.PNG')).toBe('My-Figure-final-v2');
    expect(sanitizeImageName('réseau.png')).toBe('reseau');
    expect(sanitizeImageName('###.png')).toBe('image');
    expect(sanitizeImageName('con.png')).toBe('image-con');
  });
});

describe('TeX errors', () => {
  it('gives the line only where it is a line of the document', () => {
    const log = [
      './acadus-tikz-preamble.tex:3: Undefined control sequence.',
      'l.3 \\oops',
      '/x/house.sty:9: Missing { inserted.',
      './acadus-tikz-picture.tex:12: Package tikz Error: Giving up on this path.',
    ].join('\n');
    expect(texProblems(log, { ownPreamble: false, rootFile: '/p/main.tex' })).toEqual([
      { message: 'In the preamble of main.tex: Undefined control sequence \\oops.' },
      { message: 'In house.sty, line 9: Missing { inserted.' },
      { message: 'Package tikz Error: Giving up on this path.', line: 12 },
    ]);
    expect(texProblems(log, { ownPreamble: true })[0]).toEqual({
      message: 'Undefined control sequence \\oops.',
      line: 3,
    });
  });
});
