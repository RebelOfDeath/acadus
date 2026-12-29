import { describe, expect, it } from 'vitest';
import { parseDeck } from '../../src/slides/engine';
import { draftPage } from '../../src/slides/model/draft';

const page = (body: string, before = '') => {
  const source = `\\documentclass[aspectratio=169]{beamer}\n${before}\\begin{document}\n${body}\n\\end{document}\n`;
  const deck = parseDeck(source);
  return draftPage(deck.slides[0]!, deck, source, new Map());
};
const words = (draft: ReturnType<typeof page>) =>
  draft.items.flatMap((item) => item.paragraphs.map((p) => p.runs.map((r) => r.text).join('')));

describe('a slide drawn without TeX', () => {
  it('shows the words of the title page', () => {
    const draft = page(
      '\\begin{frame}\\titlepage\\end{frame}',
      '\\title{Small Data}\\author{Ada}\n',
    );
    expect(words(draft)).toEqual(['Small Data', 'Ada']);
  });

  it('puts placed elements where the source says and the rest below the title', () => {
    const draft = page(
      '\\begin{frame}{Top}\n\\begin{itemize}\\item One\\end{itemize}\n' +
        '\\begin{textblock*}{4cm}(9cm,2cm)\nFree\n\\end{textblock*}\n\\end{frame}',
    );
    expect(draft.boxes.get('0/1')).toMatchObject({ x: 9, y: 2, width: 4 });
    expect(draft.boxes.get('0/0')!.y).toBeGreaterThan(draft.boxes.get('0/title')!.y);
  });

  it('keeps unknown LaTeX visible as it is written', () => {
    const draft = page('\\begin{frame}\n\\mystery{x}\n\\end{frame}');
    expect(
      draft.items.some((item) => `${item.label ?? ''}${words(draft).join()}`.includes('x')),
    ).toBe(true);
  });
});
