import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findTikzPictures } from '../../core/src/tikz/tex';
import { type Deck, findElement, flattenElements, parseDeck, type SlideElement } from '../src';
import { pictureOffsets } from '../src/figures';

const tour = readFileSync(new URL('./fixtures/tour.tex', import.meta.url), 'utf8');

function frame(body: string, open = '\\begin{frame}'): { source: string; deck: Deck } {
  const source = `\\documentclass{beamer}\n\\begin{document}\n${open}\n${body}\n\\end{frame}\n\\end{document}\n`;
  return { source, deck: parseDeck(source) };
}
const kinds = (elements: readonly SlideElement[] = []): string[] => elements.map((e) => e.kind);
function inner(body: string, open?: string): string[] {
  const { source, deck } = frame(body, open);
  return (deck.slides[0]?.elements ?? []).map((e) =>
    source.slice(e.innerRange.from, e.innerRange.to),
  );
}

describe('parseDeck', () => {
  const deck = parseDeck(tour);
  const slides = deck.slides;

  it('reads the preamble', () => {
    expect(deck).toMatchObject({
      isBeamer: true,
      widthCm: 16,
      heightCm: 9,
      theme: { theme: 'Madrid', colorTheme: 'default' },
      metadata: { title: { text: 'A small tour of slides' }, author: { text: 'Ada Example' } },
    });
    const { range } = deck.metadata.institute as { range: { from: number; to: number } };
    expect(tour.slice(range.from, range.to)).toBe('Example Institute');
    expect(tour.slice(deck.documentStart)).toMatch(/^\\begin\{document\}/);
  });

  it('finds slides, sections, titles and notes', () => {
    expect(slides.map((s) => [s.title?.text, s.subtitle?.text, s.section])).toEqual([
      [undefined, undefined, undefined],
      ['Outline', undefined, 'First part'],
      ['Lists', 'with steps', 'First part'],
      ['Columns', 'Text and picture', 'First part'],
      ['Placed', undefined, 'First part'],
      ['Math and tables', undefined, 'First part'],
      ['Code', undefined, 'Second part'],
      [undefined, undefined, 'Second part'],
    ]);
    expect(deck.sections.map((s) => s.beforeSlide)).toEqual([1, 6]);
    expect(slides[2]?.notes.map((n) => tour.slice(n.textRange.from, n.textRange.to))).toEqual([
      'Say hello.',
    ]);
    expect(slides[3]?.notes).toHaveLength(1);
    expect(slides[3]?.transition).toBe('transfade');
    expect(slides[6]?.fragile).toBe(true);
    for (const slide of slides) {
      expect(tour.slice(slide.range.from, slide.range.to)).toMatch(
        /^\\begin\{frame\}[^]*\\end\{frame\}$/,
      );
      if (slide.title)
        expect(tour.slice(slide.title.range.from, slide.title.range.to)).toBe(slide.title.text);
    }
  });

  it('gives each element its kind, in order', () => {
    expect(slides.map((s) => kinds(s.elements))).toEqual([
      ['titlepage'],
      ['toc'],
      ['text', 'list'],
      ['columns', 'tikz'],
      ['text', 'image'],
      ['text', 'math', 'text', 'math', 'table'],
      ['code', 'text', 'text'],
      ['raw', 'raw'],
    ]);
    const columns = slides[3]?.elements[0];
    expect(columns?.children?.map((c) => [c.columnWidth, kinds(c.children)])).toEqual([
      ['0.48\\textwidth', ['text', 'block']],
      ['0.48\\textwidth', ['image']],
    ]);
    expect(columns?.children?.[0]?.children?.[1]?.block).toMatchObject({
      style: 'block',
      title: 'A block',
    });
    expect(findElement(deck, '3/0.1.0')?.image?.name).toBe('example-image-a');
    expect(findElement(deck, '3/9.1')).toBeUndefined();
  });

  it('reads placed elements through their wrappers', () => {
    const [text, image] = slides[4]?.elements ?? [];
    expect(text?.placement).toMatchObject({ x: 1.5, y: 3, width: 5 });
    const args = text?.placement?.argsRange;
    expect(tour.slice(args?.from, args?.to)).toBe('{5cm}(1.5cm,3cm)');
    expect(tour.slice(text?.innerRange.from, text?.innerRange.to)).toBe('A placed text.');
    expect(image).toMatchObject({
      placement: { x: 8, y: 3, width: 4 },
      overlay: '2-',
      steps: [{ from: 2 }],
      image: { name: 'example-image-b', options: 'width=\\textwidth' },
    });
    expect(tour.slice(image?.range.from, image?.range.to)).toMatch(/^\\uncover<2->[^]*\}$/);
  });

  it('reads lists with levels, labels and steps', () => {
    const items = slides[2]?.elements[1]?.items ?? [];
    expect(items.map((i) => tour.slice(i.textRange.from, i.textRange.to))).toEqual([
      'One',
      'Two with $x^2$',
      'Nested',
      'Three',
    ]);
    expect(items.map((i) => [i.level, i.ordered, i.label, i.steps])).toEqual([
      [0, false, undefined, []],
      [0, false, undefined, [{ from: 3 }]],
      [1, true, undefined, [{ from: 3 }]],
      [0, false, '$\\to$', [{ from: 3 }]],
    ]);
    expect(slides[2]?.stepCount).toBe(3);
  });

  it('counts the steps of a slide', () => {
    const count = (body: string, open?: string): number | undefined =>
      frame(body, open).deck.slides[0]?.stepCount;
    expect(count('a')).toBe(1);
    expect(count('a\\pause b\\pause c')).toBe(3);
    expect(count('\\begin{itemize}[<+->]\\item a\\item b\\item c\\end{itemize}')).toBe(3);
    expect(count('\\begin{itemize}\\item<1-> a\\item<4-5> b\\end{itemize}')).toBe(5);
    expect(count('\\alert<7>{x}')).toBe(7);
    expect(
      count('\\begin{tikzpicture}\\node<3>{};\\draw[visible on=<4->];\\end{tikzpicture}'),
    ).toBe(4);
    expect(count('\\onslide<2->\nA\n\n\\onslide<3->\nB')).toBe(3);
    expect(count('a\\pause b\\pause c', '\\begin{frame}<2>')).toBe(1);
    expect(count('$a<3$ and $b>2$')).toBe(1);
    expect(count('\\begin{itemize}\\item<+-|alert@+> a\\item<+-|alert@+> b\\end{itemize}')).toBe(2);
    expect(count('\\only<handout:0|beamer:2>{x}')).toBe(2);
  });

  it('resolves pauses for what follows them', () => {
    const { deck: d } = frame(
      'One\n\n\\pause\nTwo\n\\begin{itemize}\\item a\\pause\\item b\\end{itemize}\n\\onslide<1->\nAlways',
    );
    expect(d.slides[0]?.elements.map((e) => e.steps)).toEqual([
      [],
      [{ from: 2 }],
      [{ from: 2 }],
      [],
    ]);
    expect(d.slides[0]?.elements[2]?.items?.map((i) => i.steps)).toEqual([
      [{ from: 2 }],
      [{ from: 3 }],
    ]);
  });

  it('does not take wrappers for raw code', () => {
    expect(inner('\\only<1>{\\includegraphics{a}}\\only<2>{\\includegraphics{b}}')).toEqual([
      '\\includegraphics{a}',
      '\\includegraphics{b}',
    ]);
    expect(inner('\\begin{uncoverenv}<2->\n  Text\n\\end{uncoverenv}')).toEqual(['Text']);
    expect(inner('Text with \\uncover<2->{a part} that comes later')).toEqual([
      'Text with \\uncover<2->{a part} that comes later',
    ]);
    expect(inner('\\resizebox{\\textwidth}{!}{\\begin{tikzpicture}\\end{tikzpicture}}')).toEqual([
      '\\begin{tikzpicture}\\end{tikzpicture}',
    ]);
  });

  it('puts pictures side by side as elements of their own', () => {
    expect(inner('\\includegraphics{a}\\hfill\n\\includegraphics{b}\n\nText')).toEqual([
      '\\includegraphics{a}',
      '\\includegraphics{b}',
      'Text',
    ]);
    expect(inner('\\includegraphics{a} Company')).toEqual(['\\includegraphics{a} Company']);
  });

  it('groups what one wrapper holds', () => {
    const { deck: d } = frame(
      '\\begin{figure}\\includegraphics{a}\\caption{Words}\\end{figure}\n\\only<2>{A\n\nB}',
    );
    const [figure, text] = d.slides[0]?.elements ?? [];
    expect([figure?.kind, kinds(figure?.children)]).toEqual(['column', ['image', 'text']]);
    expect(text).toMatchObject({ kind: 'text', steps: [{ from: 2, to: 2 }] });
  });

  it('is not confused by comments, verbatim text and escapes', () => {
    expect(inner('% \\pause \\end{frame}\nA \\% b % c }\n d')).toEqual(['A \\% b % c }\n d']);
    expect(inner('\\verb|\\pause}| x \\{ y')).toEqual(['\\verb|\\pause}| x \\{ y']);
    const { deck: d } = frame(
      '\\begin{lstlisting}\n\\end{itemize} % { \\pause\n\\end{lstlisting}\nAfter',
      '\\begin{frame}[fragile]',
    );
    expect(kinds(d.slides[0]?.elements)).toEqual(['code', 'text']);
    expect(d.slides[0]?.stepCount).toBe(1);
  });

  it('reads the command form of a frame and a title page outside frames', () => {
    const source =
      '\\documentclass{beamer}\\begin{document}\\maketitle\\frame{\\frametitle{T}\\begin{itemize}\\item a\\end{itemize}}\\end{document}';
    const d = parseDeck(source);
    expect(d.slides.map((s) => [s.title?.text, kinds(s.elements)])).toEqual([
      [undefined, ['titlepage']],
      ['T', ['list']],
    ]);
    expect([d.widthCm, d.heightCm]).toEqual([12.8, 9.6]);
  });

  it('reads a part of a document with the preamble of its root', () => {
    const d = parseDeck('\\section{S}\n\\begin{frame}{T}x\\end{frame}', {
      preamble: '\\documentclass[aspectratio=1610]{beamer}\\usetheme[a=b]{metropolis}',
    });
    expect(d).toMatchObject({
      isBeamer: true,
      documentStart: -1,
      widthCm: 16,
      heightCm: 10,
      theme: { theme: 'metropolis', themeOptions: 'a=b' },
    });
    expect(parseDeck('\\documentclass{article}\\begin{document}x\\end{document}').isBeamer).toBe(
      false,
    );
  });

  it('counts pictures as the diagram editor does', () => {
    const sources = [
      tour,
      '\\newcommand\\p[1]{\\begin{tikzpicture}#1\\end{tikzpicture}}\\begin{verbatim}\\begin{tikzpicture}\\end{verbatim}% \\begin{tikzpicture}\n\\verb|\\begin{tikzpicture}|\\begin{tikzpicture}\\begin{tikzpicture}\\end{tikzpicture}\\begin{tikzpicture}\\\\%\n\\end{tikzpicture}',
    ];
    for (const source of sources)
      expect(pictureOffsets(source)).toEqual(findTikzPictures(source).map((p) => p.from));
    // The template in the macro of the tour does not count.
    expect(findElement(deck, '3/1')).toMatchObject({ kind: 'tikz', figureIndex: 0 });
  });

  it('keeps every element inside its parent and its slide', () => {
    for (const slide of slides) {
      for (const element of flattenElements(slide.elements)) {
        expect(element.range.from).toBeGreaterThanOrEqual(slide.bodyRange.from);
        expect(element.range.to).toBeLessThanOrEqual(slide.bodyRange.to);
        expect(element.innerRange.from).toBeGreaterThanOrEqual(element.range.from);
        expect(element.innerRange.to).toBeLessThanOrEqual(element.range.to);
      }
    }
  });

  it('never throws on half typed source', () => {
    for (let end = 0; end < tour.length; end += 3) {
      expect(() => parseDeck(tour.slice(0, end))).not.toThrow();
      expect(() => parseDeck(tour.slice(0, end) + tour.slice(end + 7))).not.toThrow();
    }
  });

  it('reads a deck of a hundred slides quickly', () => {
    const start = tour.indexOf('\\section{First part}');
    const stop = tour.indexOf('\\end{document}');
    const long = tour.slice(0, start) + tour.slice(start, stop).repeat(15) + tour.slice(stop);
    const before = performance.now();
    expect(parseDeck(long).slides.length).toBeGreaterThan(100);
    expect(performance.now() - before).toBeLessThan(250);
  });
});
