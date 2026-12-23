import { describe, expect, it } from 'vitest';
import { describePicture, TikzSession } from '../src';
import { documentFont, engineContext } from '../src/context';

const VENUE = [
  '\\def\\small{\\@setsize\\small{10pt}\\ixpt\\@ixpt}',
  '\\newcommand{\\again}[1][x]{#1 \\again}',
  '\\def\\fine{\\finer}',
  '\\newcommand{\\R}{\\mathbb{R}}',
].join('\n');

describe('the preamble the engine reads', () => {
  it('loses font sizes and macros that call themselves, and keeps its offsets', () => {
    const read = engineContext(VENUE);
    expect(read).toHaveLength(VENUE.length);
    expect(read.split('\n').map((line) => line.trim())).toEqual([
      '',
      '',
      '\\def\\fine{\\finer}',
      '\\newcommand{\\R}{\\mathbb{R}}',
    ]);
  });

  it('renders a picture that uses a size the preamble redefines in terms of itself', async () => {
    const source = '\\begin{tikzpicture}\n\\node[font=\\small] {x};\n\\end{tikzpicture}\n';
    const snapshot = await new TikzSession().update({ source, context: VENUE });
    expect(snapshot.svg).toContain('<svg');
  });
});

describe('the text sizes of the document class', () => {
  it('follows a 12 pt class in options and in node text', async () => {
    const width = async (context: string, body: string): Promise<number> => {
      const source = `\\begin{tikzpicture}\n\\node[draw${body};\n\\end{tikzpicture}\n`;
      const { box } = describePicture(await new TikzSession().update({ source, context }))
        .nodes[0] as { box: { minX: number; maxX: number } };
      return box.maxX - box.minX;
    };
    const twelve = '\\documentclass[12pt]{article}';
    // TeX makes these nodes 68.6 and 56.0 pt wide.
    expect(await width(twelve, '] {normal text}')).toBeCloseTo(68.6, 0);
    expect(await width(twelve, ',font=\\small] {small text}')).toBeCloseTo(55.9, 0);
    expect(await width(twelve, '] {\\small small text}')).toBeCloseTo(55.9, 0);
    expect(await width('\\documentclass{article}', '] {normal text}')).toBeCloseTo(58.1, 0);
  });

  it('knows that beamer sets 11 pt', () => {
    expect(documentFont('\\documentclass{beamer}')?.namedFontSizes['normalsize']).toBe(10.95);
    expect(
      documentFont('% \\documentclass[12pt]{article}\n\\documentclass{article}'),
    ).toBeUndefined();
  });
});
