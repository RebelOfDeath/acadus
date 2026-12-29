/** Exports decks that TeX really made. `npm run test:tools` runs it, and it skips when a program is missing. */
import { execFile, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { exportPptx, markSource, parseDeck, parseMarks, type PptxInput } from '../../src';
import { partsOf, png } from './helpers';

const run = promisify(execFile);
const works = (name: string, ...options: string[]) => {
  const { error, status } = spawnSync(name, options, { stdio: 'ignore' });
  return error === undefined && status === 0;
};
const hasTools = works('pdflatex', '--version') && works('pdftocairo', '-v');
const hasFile = (name: string) => works('kpsewhich', name);
const hasPackages = ['textpos.sty', 'tikz.sty', 'booktabs.sty'].every(hasFile);
const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

const DECK = `\\documentclass[aspectratio=169]{beamer}
\\usetheme{THEME}
\\usepackage{tikz}
\\usepackage{booktabs}
\\title{A small study}
\\author{Ada Example}
\\date{\\today}
\\begin{document}
\\begin{frame}\\titlepage\\end{frame}
\\section{Results}
\\begin{frame}{One by one}
  \\begin{itemize}[<+->]
    \\item First point
    \\item Second point
    \\item Third point
  \\end{itemize}
  \\note{Take your time.}
\\end{frame}
\\begin{frame}{Numbers}
  \\begin{table}
  \\begin{tabular}{lr}
    \\toprule
    Method & Score \\\\
    \\midrule
    Ours & 93.1 \\\\
    \\bottomrule
  \\end{tabular}
  \\caption{Scores}
  \\end{table}
  \\begin{block}{Claim}
    It is better.
  \\end{block}
  \\includegraphics[width=2cm]{pic}
\\end{frame}
\\begin{frame}{Pictures}
  \\transfade
  \\[ E = mc^2 \\]
  \\begin{tikzpicture}
    \\draw (0,0) rectangle (2,1);
  \\end{tikzpicture}
\\end{frame}
\\end{document}
`;

/** Compiles the three layers once and exports both modes from them. */
async function exported(theme: string) {
  const folder = mkdtempSync(path.join(tmpdir(), 'acadus-pptx-'));
  folders.push(folder);
  const source = DECK.replace('THEME', theme);
  const deck = parseDeck(source);
  const picture = png(40, 20, (x, y) => [x * 6, y * 12, 120, 255]);
  writeFileSync(path.join(folder, 'pic.png'), picture);
  await Promise.all(
    (['all', 'theme', 'elements'] as const).map(async (show) => {
      const { preamble, body } = markSource(source, deck, { show });
      writeFileSync(path.join(folder, `${show}.tex`), preamble + body);
      // The number of frames in the footer is known in the second run.
      for (let i = 0; i < 2; i++) {
        await run(
          'pdflatex',
          ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', `${show}.tex`],
          { cwd: folder, timeout: 120_000, maxBuffer: 1 << 26 },
        );
      }
    }),
  );
  const measurements = parseMarks(readFileSync(path.join(folder, 'all.marks'), 'utf8'), deck);
  let count = 0;
  const rasterize: PptxInput['rasterize'] = async ({ layer, page, box, dpi }) => {
    const name = `raster${count++}`;
    const pixels = (cm: number) => Math.round((cm / 2.54) * dpi);
    const crop = box
      ? [
          ...['-x', pixels(box.x), '-y', pixels(box.y)],
          ...['-W', Math.max(1, pixels(box.width)), '-H', Math.max(1, pixels(box.height))],
        ]
      : [];
    await run(
      'pdftocairo',
      [
        ...['-png', '-transp', '-singlefile', '-r', dpi, '-f', page + 1, '-l', page + 1],
        ...crop,
        `${layer}.pdf`,
        name,
      ].map(String),
      { cwd: folder },
    );
    return new Uint8Array(readFileSync(path.join(folder, `${name}.png`)));
  };
  const input = {
    source,
    deck,
    measurements,
    values: new Map<string, string>(),
    loadImage: async (name: string) =>
      name === 'pic' ? ({ data: picture, type: 'png' } as const) : undefined,
    rasterize,
    created: new Date(2026, 11, 29, 12),
  };
  const result = async (mode: PptxInput['mode']) => {
    const { data, report } = await exportPptx({ ...input, mode });
    const parts = partsOf(data);
    const slides = Array.from(
      { length: report.slides },
      (_, i) => parts.get(`ppt/slides/slide${i + 1}.xml`) ?? '',
    );
    return { parts, report, slides };
  };
  return {
    pageCount: measurements.pages.length,
    editable: await result('editable'),
    pictures: await result('pictures'),
  };
}

function checkPackage(parts: ReadonlyMap<string, string>, slides: readonly string[]): void {
  for (const [name, xml] of parts) {
    if (!name.endsWith('.rels')) continue;
    const folder = name.replace(/_rels\/[^/]+$/, '');
    for (const [, target = '', mode] of xml.matchAll(
      /Target="([^"]+)"( TargetMode="External")?/g,
    )) {
      if (mode) continue;
      const part = new URL(target, `http://x/${folder}`).pathname.slice(1);
      expect(parts.has(part), `${name} leads to ${part}`).toBe(true);
    }
  }
  slides.forEach((xml, index) => {
    const links = parts.get(`ppt/slides/_rels/slide${index + 1}.xml.rels`) ?? '';
    for (const [, id] of xml.matchAll(/r:(?:embed|id|link)="([^"]+)"/g)) {
      expect(links).toContain(`Id="${id}"`);
    }
    const ids = [...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map(([, id]) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [, id] of xml.matchAll(/spid="(\d+)"/g)) expect(ids).toContain(id);
  });
}

describe.skipIf(!hasTools || !hasPackages)('a deck that TeX made', () => {
  for (const [theme, sectionPages] of [
    ['metropolis', 1],
    ['Madrid', 0],
  ] as const) {
    it.skipIf(!hasFile(`beamertheme${theme}.sty`))(
      `is a PowerPoint file with ${theme}`,
      { timeout: 180_000 },
      async () => {
        const { editable, pictures, pageCount } = await exported(theme);
        expect(pageCount).toBe(6 + sectionPages);

        checkPackage(editable.parts, editable.slides);
        expect(editable.slides).toHaveLength(4 + sectionPages);
        const named = (text: string) => {
          const found = editable.slides.find((xml) => xml.includes(`<a:t>${text}</a:t>`));
          expect(found, text).toBeDefined();
          return found ?? '';
        };
        expect(named('A small study')).toContain('type="ctrTitle"');
        expect(named('A small study')).toContain('December 29, 2026');

        const list = named('One by one');
        expect(list).toContain('type="title"');
        // The first point is there from the start, and each of the others comes with a click.
        const clicks = [...list.matchAll(/nodeType="clickEffect"/g)];
        expect(clicks).toHaveLength(2);
        const paragraphs = [...list.matchAll(/<p:pRg st="(\d+)" end="\d+"\/>/g)].map(
          ([, st]) => st,
        );
        expect([...new Set(paragraphs)]).toEqual(['1', '2']);
        expect(list).toContain('<a:t>Third point</a:t>');
        const notes = [...editable.parts].filter(([name]) => /notesSlide\d+\.xml$/.test(name));
        expect(notes.map(([, xml]) => xml.includes('Take your time.'))).toEqual([true]);

        const numbers = named('Numbers');
        expect(numbers).toContain('<a:tbl>');
        expect(numbers).toContain('<a:t>93.1</a:t>');
        expect(numbers).toContain('<a:t>It is better.</a:t>');
        // The word before a caption is part of its text, and the texts at the foot are texts too.
        expect(numbers).toMatch(/<a:t>Table(?: 1)?: <\/a:t><\/a:r><a:r>.*?<a:t>Scores<\/a:t>/);
        expect(numbers).toMatch(/name="Footer \d+"/);
        if (theme === 'Madrid') {
          expect(numbers).toContain('<a:t>A small study</a:t>');
          expect(numbers).toMatch(/type="slidenum">.*?<a:t>3<\/a:t><\/a:fld>/);
        }
        expect(numbers).toContain('<p:pic>');
        expect(named('Pictures')).toContain('<p:fade/>');

        const index = (part: string) => editable.report.pictures.filter((p) => p.element === part);
        expect(index('Formula')).toEqual([expect.objectContaining({ slide: 3 })]);
        expect(index('Diagram')).toEqual([expect.objectContaining({ slide: 3 })]);
        expect(editable.report.pictures).toHaveLength(2 + sectionPages);
        expect(editable.report.warnings).toEqual([]);

        checkPackage(pictures.parts, pictures.slides);
        expect(pictures.slides).toHaveLength(pageCount);
        for (const xml of pictures.slides) {
          expect(xml.match(/<p:pic>/g)).toHaveLength(1);
          expect(xml).not.toContain('<p:timing');
        }
        expect(pictures.report.warnings).toEqual([]);
      },
    );
  }
});
