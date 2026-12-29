import { describe, expect, it } from 'vitest';
import { parseDeck } from '../../src/parse';
import { exportPptx } from '../../src/pptx';
import type { Box, FooterText, MeasuredPage, MeasuredText, PptxInput } from '../../src/types';
import { inputOf, page, type Painted, partsOf, png, textAt } from './helpers';

const HEAD = `\\documentclass[aspectratio=169]{beamer}
\\title{Tom \\& Jerry <1>}
\\author{Ada \\and Bob}
\\begin{document}
`;

function deck(body: string, head = HEAD): string {
  return `${head}${body}\n\\end{document}\n`;
}

async function run(
  source: string,
  pages: MeasuredPage[],
  painted: Painted[] = [],
  more: Partial<PptxInput> = {},
) {
  const input = inputOf(source, parseDeck(source), pages, painted, more);
  const { data, report } = await exportPptx(input);
  const parts = partsOf(data);
  return {
    data,
    report,
    parts,
    calls: input.calls,
    slide: (number: number) => parts.get(`ppt/slides/slide${number}.xml`) ?? '',
    links: (number: number) => parts.get(`ppt/slides/_rels/slide${number}.xml.rels`) ?? '',
  };
}

const TITLE: Box = { x: 1, y: 0.5, width: 14, height: 0.8 };
const title = (index = 0) =>
  textAt(`${index}/title`, 0, 1, 1.1, 14, { sizePt: 14.4, color: '#3333b2' });

describe('the file', () => {
  it('has every part that is named, and relationships that lead somewhere', async () => {
    const source = deck('\\begin{frame}{One}Hello\\note{Say hello}\\end{frame}');
    const { parts } = await run(source, [
      page(0, 0, 1, { '0/title': TITLE, '0/0': { x: 1, y: 3, width: 14, height: 0.5 } }, [
        title(),
        textAt('0/0', 0, 1, 3.4, 14),
      ]),
    ]);
    const types = parts.get('[Content_Types].xml') ?? '';
    for (const [, name] of types.matchAll(/PartName="\/([^"]+)"/g)) {
      expect(parts.has(name ?? '')).toBe(true);
    }
    for (const [name, xml] of parts) {
      if (!name.endsWith('.rels')) continue;
      const folder = name.replace(/_rels\/[^/]+$/, '');
      for (const [, target, mode] of xml.matchAll(/Target="([^"]+)"( TargetMode="External")?/g)) {
        if (mode) continue;
        const path = new URL(target ?? '', `http://x/${folder}`).pathname.slice(1);
        expect(parts.has(path), `${name} leads to ${path}`).toBe(true);
      }
      const ids = [...xml.matchAll(/ Id="([^"]+)"/g)].map((match) => match[1]);
      expect(new Set(ids).size).toBe(ids.length);
    }
    expect(parts.get('docProps/core.xml')).toContain(
      '<dc:title>Tom &amp; Jerry &lt;1&gt;</dc:title>',
    );
    expect(parts.get('docProps/core.xml')).toContain('<dc:creator>Ada, Bob</dc:creator>');
    expect(parts.get('docProps/core.xml')).toContain('2026-01-02T03:04:05Z');
    expect(parts.get('ppt/notesSlides/notesSlide1.xml')).toContain('<a:t>Say hello</a:t>');
  });

  it('is the same for the same input', async () => {
    const source = deck('\\begin{frame}{One}Hello\\end{frame}');
    const pages = [
      page(0, 0, 1, { '0/0': { x: 1, y: 3, width: 14, height: 0.5 } }, [
        title(),
        textAt('0/0', 0, 1, 3.4, 14),
      ]),
    ];
    const first = await run(source, pages);
    const second = await run(source, pages);
    expect(first.data).toEqual(second.data);
  });

  it('has the standard sizes of PowerPoint', async () => {
    const wide = await run(deck('\\begin{frame}x\\end{frame}'), [page(0, 0, 1, {})]);
    expect(wide.parts.get('ppt/presentation.xml')).toContain(
      '<p:sldSz cx="12192000" cy="6858000"/>',
    );
    const old = await run(
      deck('\\begin{frame}x\\end{frame}', '\\documentclass{beamer}\n\\begin{document}\n'),
      [page(0, 0, 1, {})],
    );
    expect(old.parts.get('ppt/presentation.xml')).toContain(
      '<p:sldSz cx="9144000" cy="6858000" type="screen4x3"/>',
    );
  });

  it('gives sections to the slides and shares one background', async () => {
    const source = deck(
      '\\begin{frame}{A}\\end{frame}\\section{S \\& T}\\begin{frame}{B}\\end{frame}\\begin{frame}{C}\\end{frame}',
    );
    const { parts, slide } = await run(
      source,
      [0, 1, 2].map((index) => page(index, index, 1, {}, [title(index)])),
    );
    const presentation = parts.get('ppt/presentation.xml') ?? '';
    expect(presentation).toContain('name="Default Section"');
    expect(presentation).toContain('name="S &amp; T"');
    expect(presentation.match(/<p14:sldId /g)).toHaveLength(3);
    expect([...parts.keys()].filter((name) => name.startsWith('ppt/media/'))).toHaveLength(1);
    expect(slide(1)).not.toContain('<p:bg>');
    expect(parts.get('ppt/slideLayouts/slideLayout3.xml')).toContain('<p:bg>');
  });

  it('leaves out a slide without a page and says so', async () => {
    const source = deck('\\begin{frame}{A}\\end{frame}\\begin{frame}{B}\\end{frame}');
    const { report } = await run(source, [page(0, 1, 1, {}, [title(1)])]);
    expect(report.slides).toBe(1);
    expect(report.warnings).toEqual(['Slide 1: TeX made no page of it, so it is left out.']);
  });
});

describe('text', () => {
  const body = (latex: string, style = {}, more: Partial<PptxInput> = {}) =>
    run(
      deck(`\\begin{frame}{T}${latex}\\end{frame}`),
      [
        page(0, 0, 1, { '0/0': { x: 1, y: 3, width: 14, height: 0.5 } }, [
          title(),
          textAt('0/0', 0, 1, 3.4, 14, style),
        ]),
      ],
      [],
      more,
    );

  it('has a real title and styled runs at the measured place', async () => {
    const { slide } = await body('Plain \\textbf{bold} \\textit{it} \\texttt{code} H$_2$O');
    const xml = slide(1);
    expect(xml).toContain('<p:ph type="title"/>');
    expect(xml).toMatch(/<a:off x="762000" y="\d+"\/>/);
    expect(xml).toContain('b="1" dirty="0"></a:rPr><a:t>bold</a:t>');
    expect(xml).toContain('i="1"');
    expect(xml).toContain('typeface="Courier New"');
    expect(xml).toContain('baseline="-25000"');
    // 10.95 TeX points on a slide 2.1167 times as large, 4 percent smaller for the wider font.
    expect(xml).toContain('sz="2220"');
  });

  it('writes values, links and colors', async () => {
    const { slide, links } = await body(
      '\\acadusvalue{acc} \\href{https://example.org/?a=1&b=2}{\\textcolor{red}{here}} \\href{javascript:x}{no}',
      {},
      { values: new Map([['acc', '93.1\\%']]) },
    );
    expect(slide(1)).toContain('<a:t>93.1%</a:t>');
    expect(slide(1)).toContain('<a:srgbClr val="FF0000"/>');
    expect(slide(1)).toMatch(/<a:hlinkClick r:id="rId\d+">/);
    expect(links(1)).toContain('Target="https://example.org/?a=1&amp;b=2" TargetMode="External"');
    expect(links(1)).not.toContain('javascript');
  });

  it('writes Hebrew from right to left and drops control characters', async () => {
    const { slide } = await body('\u05e9\u05dc\u05d5\u05dd \u0007x');
    expect(slide(1)).toContain('algn="r" rtl="1"');
    expect(slide(1)).toContain('lang="he-IL"');
    expect(slide(1)).toContain('<a:t>\u05e9\u05dc\u05d5\u05dd x</a:t>');
  });

  it('keeps one line on one line with a smaller size', async () => {
    const long = 'The quick brown fox jumps over the lazy dog and runs away from it again';
    const { slide } = await run(deck(`\\begin{frame}${long}\\end{frame}`), [
      page(0, 0, 1, { '0/0': { x: 1, y: 3, width: 10.6, height: 0.5 } }, [
        textAt('0/0', 0, 1, 3.4, 10.6),
      ]),
    ]);
    const size = Number(/ sz="(\d+)"[^>]*><\/a:rPr><a:t>The/.exec(slide(1))?.[1]);
    expect(size).toBeLessThan(2220);
    expect(size).toBeGreaterThan(1770);
  });

  it('makes a picture of text that runs cannot say, with a reason', async () => {
    const { slide, report, calls } = await run(
      deck('\\begin{frame}{T}See $\\frac{a}{b}$\\end{frame}'),
      [
        page(0, 0, 1, { '0/0': { x: 1, y: 3, width: 14, height: 0.5 } }, [
          title(),
          textAt('0/0', 0, 1, 3.4, 14),
        ]),
      ],
      [{ box: { x: 1, y: 3, width: 4, height: 0.5 }, color: '#000000' }],
    );
    expect(report.pictures).toEqual([{ slide: 0, element: 'Text', reason: 'A fraction.' }]);
    expect(slide(1)).toContain('<p:pic>');
    const cut = calls.find(({ box }) => box !== undefined);
    expect(cut?.layer).toBe('elements');
    // The empty rest of the line is not in the picture.
    expect(cut?.box?.width).toBeLessThan(4.2);
  });
});

describe('lists and steps', () => {
  const list = `\\begin{frame}{T}
\\begin{itemize}[<+->]
  \\item One
  \\item Two
    \\begin{itemize}
      \\item Inner
    \\end{itemize}
\\end{itemize}
\\only<2>{\\begin{equation*}x\\end{equation*}}
\\end{frame}`;
  const texts: MeasuredText[] = [
    title(),
    textAt('0/0', 0, 2, 3, 13),
    textAt('0/0', 1, 2, 4, 13),
    textAt('0/0', 2, 3, 5, 12, { sizePt: 10 }),
  ];
  const box = { '0/0': { x: 1.5, y: 2.6, width: 13.5, height: 2.6 } };

  it('has levels, bullets and one click for each step', async () => {
    const formula = { x: 5, y: 6, width: 2, height: 1 };
    const painted: Painted[] = [
      { box: { x: 1.6, y: 2.8, width: 0.15, height: 0.15 }, color: '#aa0000', pages: [0, 1, 2] },
      { box: { x: 2, y: 2.8, width: 1, height: 0.2 }, color: '#000000', pages: [0, 1, 2] },
      { box: { x: 2, y: 3.8, width: 1, height: 0.2 }, color: '#000000', pages: [1, 2] },
      { box: { x: 3, y: 4.8, width: 1, height: 0.2 }, color: '#000000', pages: [2] },
      { box: formula, color: '#000000', pages: [1] },
    ];
    const { slide, report } = await run(
      deck(list),
      [1, 2, 3].map((step) =>
        page(step - 1, 0, step, step === 2 ? { ...box, '0/1': formula } : box, texts),
      ),
      painted,
    );
    const xml = slide(1);
    expect(report.slides).toBe(1);
    expect(xml).toContain('lvl="1"');
    expect(xml.match(/<a:buChar /g)).toHaveLength(3);
    expect(xml).toContain('<a:buClr><a:srgbClr val="AA0000"/></a:buClr>');
    expect(xml.match(/nodeType="clickEffect"/g)).toHaveLength(2);
    expect(xml).toContain('<p:pRg st="1" end="1"/>');
    expect(xml).toContain('<p:pRg st="2" end="2"/>');
    expect(xml).toContain('presetClass="exit"');
    const ids = [...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map((match) => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('becomes one slide for each step when text moves', async () => {
    const source = deck('\\begin{frame}{T}\\only<2>{\\[x\\]}\n\nHello\\end{frame}');
    const { report, slide } = await run(source, [
      page(0, 0, 1, { '0/1': { x: 1, y: 3, width: 14, height: 0.5 } }, [
        title(),
        textAt('0/1', 0, 1, 3.4, 14),
      ]),
      page(
        1,
        0,
        2,
        {
          '0/0': { x: 1, y: 3, width: 14, height: 1 },
          '0/1': { x: 1, y: 5, width: 14, height: 0.5 },
        },
        [title(), textAt('0/1', 0, 1, 5.4, 14)],
      ),
    ]);
    expect(report.slides).toBe(2);
    expect(report.warnings).toEqual([
      'Slide 1: it became 2 slides, because a text moves from step to step.',
    ]);
    expect(slide(2)).toContain('<p:ph type="title"/>');
    expect(slide(1)).not.toContain('<p:timing>');
  });

  it('shows emphasis that belongs to one step on that step only', async () => {
    const source = deck('\\begin{frame}{T}Now \\textbf<2>{this}\\end{frame}');
    const at = { '0/0': { x: 1, y: 3, width: 14, height: 0.5 } };
    const { report, slide } = await run(
      source,
      [1, 2].map((step) => page(step - 1, 0, step, at, [title(), textAt('0/0', 0, 1, 3.4, 14)])),
    );
    expect(report.slides).toBe(2);
    expect(slide(1)).toContain('<a:t>Now this</a:t>');
    expect(slide(2)).toContain('b="1" dirty="0"></a:rPr><a:t>this</a:t>');
  });
});

describe('images, tables and blocks', () => {
  const image = png(40, 20, () => [1, 2, 3, 255]);

  it('embeds an image once, as it is', async () => {
    const source = deck(
      '\\begin{frame}\\includegraphics[width=4cm]{a}\\end{frame}\\begin{frame}\\includegraphics[width=4cm]{b}\\end{frame}',
    );
    const at = { x: 1, y: 3, width: 4, height: 2 };
    const { parts, report, slide } = await run(
      source,
      [page(0, 0, 1, { '0/0': at }), page(1, 1, 1, { '1/0': at })],
      [{ box: at, color: '#010203' }],
      { loadImage: async () => ({ data: image, type: 'png' }) },
    );
    // The image and the background.
    expect([...parts.keys()].filter((name) => name.startsWith('ppt/media/'))).toHaveLength(2);
    expect(report.pictures).toEqual([]);
    expect(slide(1)).toContain('descr="a"');
    expect(slide(1)).toContain('<a:ext cx="3048000" cy="1524000"/>');
  });

  it('draws another format from the page', async () => {
    const at = { x: 1, y: 3, width: 4, height: 2 };
    const { report } = await run(
      deck('\\begin{frame}\\includegraphics{a.pdf}\\end{frame}'),
      [page(0, 0, 1, { '0/0': at })],
      [{ box: at, color: '#010203' }],
    );
    expect(report.pictures[0]?.reason).toContain('not PNG or JPEG');
  });

  it('makes a native table', async () => {
    const source = deck(
      '\\begin{frame}\\begin{tabular}{lr}\\hline A & \\multicolumn{1}{c}{B} \\\\ \\hline x \\& y & 2 \\\\ \\hline\\end{tabular}\\end{frame}',
    );
    const { slide, report } = await run(source, [
      page(0, 0, 1, { '0/0': { x: 1, y: 3, width: 4, height: 1.1 } }, [
        textAt('0/0', 0, 1.2, 3.4, 0),
        textAt('0/0', 1, 3.5, 3.4, 0),
        textAt('0/0', 2, 1.2, 3.9, 0),
        textAt('0/0', 3, 3.6, 3.9, 0),
      ]),
    ]);
    expect(report.pictures).toEqual([]);
    const xml = slide(1);
    expect(xml.match(/<a:tr /g)).toHaveLength(2);
    expect(xml.match(/<a:gridCol /g)).toHaveLength(2);
    expect(xml).toContain('<a:t>x &amp; y</a:t>');
  });

  it('makes filled shapes of a block and groups them with its text', async () => {
    const source = deck('\\begin{frame}\\begin{block}{Claim}Yes\\end{block}\\end{frame}');
    const { slide, report } = await run(
      source,
      [
        page(
          0,
          0,
          1,
          {
            '0/0': { x: 1, y: 3, width: 10, height: 2 },
            '0/0.0': { x: 1.2, y: 4, width: 9.6, height: 0.5 },
          },
          [
            textAt('0/0', 0, 1.2, 3.5, 9.6, { color: '#ffffff' }),
            textAt('0/0.0', 0, 1.2, 4.4, 9.6),
          ],
        ),
      ],
      [
        { box: { x: 1, y: 3, width: 10, height: 0.8 }, color: '#3333b2' },
        { box: { x: 1, y: 3.8, width: 10, height: 1.2 }, color: '#eeeeff' },
      ],
    );
    expect(report.pictures).toEqual([]);
    const xml = slide(1);
    expect(xml).toContain('<p:grpSp>');
    expect(xml).toContain('<a:srgbClr val="3333B2"/>');
    expect(xml).toContain('<a:srgbClr val="EEEEFF"/>');
    expect(xml).toContain('<a:t>Claim</a:t>');
    expect(xml).toContain('<a:t>Yes</a:t>');
  });

  it('finds a fill that reaches beyond the box of the block, and what else stands on it', async () => {
    const source = deck('\\begin{frame}\\begin{block}{Claim}Yes\\end{block}\\end{frame}');
    const { slide, report } = await run(
      source,
      [
        page(
          0,
          0,
          1,
          {
            '0/0': { x: 1.2, y: 3, width: 9.6, height: 2.5 },
            '0/0.0': { x: 1.2, y: 4, width: 9.6, height: 0.5 },
          },
          [textAt('0/0', 0, 1.2, 3.5, 9.6), textAt('0/0.0', 0, 1.2, 4.4, 9.6)],
        ),
      ],
      [
        { box: { x: 1, y: 3, width: 10, height: 0.8 }, color: '#3333b2' },
        { box: { x: 1, y: 3.8, width: 10, height: 1.7 }, color: '#eeeeff' },
        { box: { x: 1.2, y: 4.9, width: 3, height: 0.1 }, color: '#000000' },
      ],
    );
    expect(report.pictures).toEqual([
      expect.objectContaining({
        element: 'Drawing',
        reason: expect.stringContaining('footnote') as string,
      }),
    ]);
    const [, x, width] =
      /name="Block \d+".*?<a:off x="(\d+)".*?<a:ext cx="(\d+)"/.exec(slide(1)) ?? [];
    // 1 cm and 10 cm of a slide that is 9 cm high there and 19.05 cm here.
    expect(Number(x) / 762000).toBeCloseTo(1, 1);
    expect(Number(width) / 762000).toBeCloseTo(10, 1);
  });

  it('cuts out what no element explains', async () => {
    const { report } = await run(
      deck('\\begin{frame}{T}\\end{frame}'),
      [page(0, 0, 1, { '0/title': TITLE }, [title()])],
      [{ box: { x: 12, y: 8, width: 1, height: 0.5 }, color: '#000000' }],
    );
    expect(report.pictures).toHaveLength(1);
    expect(report.pictures[0]?.element).toBe('Drawing');
  });

  it('warns when TeX did not say where an element is', async () => {
    const { report } = await run(deck('\\begin{frame}\\[x\\]\\end{frame}'), [page(0, 0, 1, {})]);
    expect(report.warnings).toEqual(['Slide 1: TeX did not say where the formula is.']);
  });
});

describe('pages', () => {
  it('makes a picture of a page of the theme, at its place', async () => {
    const source = deck('\\section{Part}\n\\begin{frame}{T}a\\end{frame}');
    const text = { x: 1, y: 3, width: 14, height: 0.5 };
    const { report, slide, parts } = await run(source, [
      page(0, -1, 1, {}),
      page(1, 0, 1, { '0/title': TITLE, '0/0': text }, [title(), textAt('0/0', 0, 1, 3.4, 14)]),
    ]);
    expect(report.slides).toBe(2);
    expect(report.pictures).toEqual([
      expect.objectContaining({ slide: 0, element: 'Page before the slide' }),
    ]);
    expect(slide(1)).toContain('descr="Part"');
    expect(slide(2)).toContain('<a:t>T</a:t>');
    expect(parts.get('ppt/presentation.xml')).toContain('name="Part"');
  });

  it('writes a frame that goes on over two pages as two slides', async () => {
    const source = deck(
      '\\begin{frame}[allowframebreaks]{T}\\begin{itemize}\\item Up\\item Down\\end{itemize}\\end{frame}',
    );
    const list = { x: 1, y: 3, width: 14, height: 0.5 };
    const { report, slide } = await run(source, [
      page(0, 0, 1, { '0/title': TITLE, '0/0': list }, [title(), textAt('0/0', 0, 2, 3.4, 13)]),
      page(1, 0, 1, { '0/title': TITLE, '0/0': list }, [title(), textAt('0/0', 1, 2, 3.4, 13)]),
    ]);
    expect(report).toMatchObject({ slides: 2, pictures: [], warnings: [] });
    expect(slide(1)).toContain('Up');
    expect(slide(1)).not.toContain('Down');
    expect(slide(2)).toContain('Down');
    expect(slide(1)).not.toContain('<p:timing');
  });

  it('has the texts of the title page, with the title in its placeholder', async () => {
    const source = deck('\\begin{frame}\\titlepage\\end{frame}');
    const { slide, report } = await run(source, [
      page(0, 0, 1, { '0/0': { x: 1, y: 2, width: 14, height: 4 } }, [
        textAt('0/0', 0, 5, 3, 14),
        textAt('0/0', 2, 6, 4, 14),
      ]),
    ]);
    expect(report.pictures).toEqual([]);
    expect(slide(1)).toContain('type="ctrTitle"');
    expect(slide(1)).toContain('Tom &amp; Jerry &lt;1&gt;');
    expect(slide(1)).toMatch(/name="Author \d+"/);
    expect(slide(1)).toContain('Bob');
  });
});

describe('the foot of the page', () => {
  const source = '\\begin{document}\\begin{frame}{T}\n\\end{frame}\\end{document}';
  const deck = parseDeck(source);
  const foot = (number: number): FooterText => ({
    runs: [{ text: String(number), number }, { text: ' / 9' }],
    x: 15,
    width: 0.6,
    baseline: 8.9,
    align: 'right',
    style: { sizePt: 6, family: 'cmss', bold: false, italic: false, color: '#ffffff' },
  });
  const slidesOf = async (...numbers: number[]) => {
    const pages = numbers.map((number, index) => ({
      ...page(index, 0, index + 1, {}),
      footer: [foot(number)],
    }));
    const { data, report } = await exportPptx(inputOf(source, deck, pages));
    const parts = partsOf(data);
    return Array.from(
      { length: report.slides },
      (_, index) => parts.get(`ppt/slides/slide${index + 1}.xml`) ?? '',
    );
  };

  it('is text, and its number is that of the slide', async () => {
    const [xml = ''] = await slidesOf(1);
    expect(xml).toMatch(/name="Footer \d+"/);
    expect(xml).toMatch(/<a:fld id="[^"]+" type="slidenum">.*<a:t>1<\/a:t><\/a:fld>/);
    expect(xml).toContain('<a:t> / 9</a:t>');
    expect(xml).toContain('algn="r"');
  });

  it('keeps a number that is not that of the slide in the file', async () => {
    const [xml = ''] = await slidesOf(4);
    expect(xml).not.toContain('slidenum');
    expect(xml).toContain('<a:t>4</a:t>');
  });

  it('makes a slide for each step when it changes between steps', async () => {
    expect(await slidesOf(1, 1)).toHaveLength(1);
    expect(await slidesOf(1, 2)).toHaveLength(2);
  });
});

describe('the date of the title page', () => {
  const written = async (preamble: string) =>
    run(
      `\\documentclass{beamer}${preamble}\\title{T}\\begin{document}\\begin{frame}\\titlepage\\end{frame}\\end{document}`,
      [
        page(0, 0, 1, { '0/0': { x: 1, y: 2, width: 10, height: 4 } }, [
          textAt('0/0', 0, 5, 3, 10),
          textAt('0/0', 4, 5, 5, 10),
        ]),
      ],
      [{ box: { x: 5, y: 4.7, width: 2, height: 0.3 }, color: '#000000' }],
      { created: new Date(2026, 11, 29) },
    );

  it('is text for \\today, also without a \\date', async () => {
    for (const preamble of ['\\date{Delft, \\today}', '']) {
      const { slide, report } = await written(preamble);
      expect(report.pictures).toEqual([]);
      expect(slide(1)).toContain('December 29, 2026');
    }
  });

  it('is a picture in another language, and what the document says when it defines it', async () => {
    const { report } = await written('\\usepackage[ngerman]{babel}\\date{\\today}');
    expect(report.pictures).toEqual([expect.objectContaining({ element: 'Title page date' })]);
    const own = await written('\\renewcommand{\\today}{Yesterday}\\date{\\today}');
    expect(own.slide(1)).toContain('Yesterday');
  });
});

describe('pictures mode', () => {
  it('has one picture for each page, with the transition and the notes', async () => {
    const source = deck('\\begin{frame}{T}\\transfade a\\pause b\\note{N}\\end{frame}');
    const { report, slide, parts } = await run(
      source,
      [page(0, 0, 1, {}), page(1, 0, 2, {})],
      [{ box: { x: 1, y: 1, width: 2, height: 2 }, color: '#123456', pages: [1] }],
      { mode: 'pictures' },
    );
    expect(report.slides).toBe(2);
    expect(report.pictures).toHaveLength(1);
    expect(slide(1)).toContain('<p:fade/>');
    expect(slide(2)).toContain('descr="T, step 2 of 2"');
    expect(slide(1)).toContain('<a:ext cx="12192000" cy="6858000"/>');
    expect([...parts.keys()].filter((name) => name.startsWith('ppt/notesSlides/n'))).toHaveLength(
      2,
    );
  });
});
