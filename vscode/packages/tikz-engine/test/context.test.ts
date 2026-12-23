import { describe, expect, it } from 'vitest';
import { TikzSession } from '../src';
import { engineContext } from '../src/context';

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
