import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LAYOUTS, parseDeck } from '@acadus/slides';
import { describe, expect, it } from 'vitest';
import { placeholdersIn, placeholdersOf } from '../../src/slides/tools/placeholders';
import { resources } from './setup';

const folder = path.join(resources, 'slide-templates');
const templates = readdirSync(folder, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => readFileSync(path.join(folder, entry.name, 'main.tex'), 'utf8'));
const known = placeholdersOf(templates);

/** What each slide still has, with the ids of the elements. */
function found(source: string): string[][] {
  const deck = parseDeck(source);
  return deck.slides.map((slide) =>
    placeholdersIn(source, deck, slide, known).map(
      ({ element, what }) => `${element?.id ?? 'slide'}: ${what}`,
    ),
  );
}

const deck = (...body: string[]): string =>
  ['\\documentclass{beamer}', '\\begin{document}', ...body, '\\end{document}', ''].join('\n');

describe('example text', () => {
  it('is found in every template as it comes', () => {
    expect(templates.length).toBeGreaterThan(5);
    for (const template of templates) {
      const slides = found(template);
      expect(slides[0]).toEqual([
        '0/0: the example text "Title of the talk" as title, "One line that says what it is about" as subtitle, "Your Name" as author, "Your Institute" as institute',
      ]);
      expect(slides[1], 'an outline is no example').toEqual([]);
      for (const slide of slides.slice(2)) expect(slide).not.toEqual([]);
      expect(slides.flat().join('\n')).toContain('the example table');
    }
  });

  it('is found in every layout that has some', () => {
    for (const layout of LAYOUTS) {
      const [slide] = found(deck(layout.source));
      if (['title', 'blank'].includes(layout.id)) expect(slide, layout.id).toEqual([]);
      else expect(slide, layout.id).not.toEqual([]);
    }
    const all = found(deck(...LAYOUTS.map((l) => l.source))).flat();
    expect(all.some((what) => what.endsWith('the example image'))).toBe(true);
    expect(all.some((what) => what.endsWith('the example diagram'))).toBe(true);
    expect(all.some((what) => what.endsWith('"The text of the quote", "Who said it"'))).toBe(true);
  });

  it('is only what is left of it after an edit', () => {
    expect(
      found(
        deck(
          '\\begin{frame}{Ours is faster}',
          '\\begin{itemize}',
          '\\item<2-> First point',
          '\\item It takes 9 s',
          '\\end{itemize}',
          '\\end{frame}',
        ),
      ),
    ).toEqual([['0/0: the example text "First point"']]);
    const edited = templates[0]!.replace('Your Name', 'Ada Lovelace').replace('84.5', '91.2');
    const slides = found(edited);
    expect(slides[0]![0]).not.toContain('author');
    expect(slides.flat().join('\n')).not.toContain('the example table');
  });

  it('is not what people wrote with the same words in it or in another place', () => {
    expect(
      found(
        deck(
          '\\title{Title of the talk that I gave}',
          '\\author{First point}',
          '\\begin{frame}\\titlepage\\end{frame}',
          '\\begin{frame}{Outline}\\tableofcontents\\end{frame}',
          '\\begin{frame}{Results}',
          '\\begin{itemize}\\item The first point is speed\\item What is still missing\\end{itemize}',
          '\\end{frame}',
          '\\begin{frame}{What to take home}Your Name\\end{frame}',
          '\\begin{frame}{Title page design}',
          '\\begin{block}{First}We ask people.\\end{block}',
          '\\includegraphics{example-image-of-ours}',
          '\\end{frame}',
        ),
      ).flat(),
    ).toEqual([]);
  });
});
