import { describe, expect, it } from 'vitest';
import {
  LaTeXBindingParser,
  paragraphAround,
  parseGeneratedValuesContent,
  parseLatexBindings,
  valueMacroIdsIn,
} from '../../src/latex';
import { latexWorkspace } from './helpers';

const parse = (content: string, path = 'paper/main.tex') => parseLatexBindings(content, path);

describe('LaTeXBindingParserTest (ported)', () => {
  it('testFigureCommentBinding', () => {
    const content = [
      '\\begin{figure}',
      '% acadus:figure id=fig_loss',
      '\\includegraphics{figures/loss.pdf}',
      '\\caption{Training loss}',
      '\\end{figure}',
    ].join('\n');
    const bindings = parse(content);
    expect(bindings).toHaveLength(1);
    const binding = bindings[0]!;
    expect(binding.artifactId).toBe('fig_loss');
    expect(binding.kind).toBe('figure');
    const bound = content.slice(binding.startOffset, binding.endOffset);
    expect(bound).toContain('% acadus:figure');
    expect(bound).toContain('\\includegraphics');
    expect(bound.endsWith('{figures/loss.pdf}')).toBe(true);
  });

  it('testFigureCommentWithOptionalArgs', () => {
    const bindings = parse(
      '% acadus:figure id=fig_loss\n\\includegraphics[width=0.8\\textwidth]{figures/loss.pdf}',
    );
    expect(bindings.map((b) => b.artifactId)).toEqual(['fig_loss']);
  });

  it('testFigureOptionalArgKeyBinding', () => {
    const content = '\\includegraphics[width=0.8\\textwidth,acadus=fig_loss]{figures/loss.pdf}';
    const bindings = parse(content);
    expect(bindings).toHaveLength(1);
    expect(bindings[0]).toMatchObject({ artifactId: 'fig_loss', kind: 'figure', startOffset: 0 });
    expect(bindings[0]!.endOffset).toBe(content.length);
  });

  it('testValueMacroBinding', () => {
    const bindings = parse(
      'The model achieved an accuracy of \\acadusvalue{acc} on the held-out set.',
    );
    expect(bindings).toHaveLength(1);
    expect(bindings[0]).toMatchObject({ artifactId: 'acc', kind: 'value', renderedText: null });
  });

  it('testMultipleValueMacros', () => {
    const bindings = parse('Accuracy is \\acadusvalue{acc} and F1 is \\acadusvalue{f1}.');
    expect(bindings.map((b) => b.artifactId)).toEqual(['acc', 'f1']);
  });

  it('testMixedFigureAndValueBindings', () => {
    const bindings = parse(
      [
        '\\begin{figure}',
        '% acadus:figure id=fig_loss',
        '\\includegraphics{figures/loss.pdf}',
        '\\caption{Training loss}',
        '\\end{figure}',
        '',
        'The accuracy is \\acadusvalue{acc} on the test set.',
      ].join('\n'),
    );
    expect(bindings).toHaveLength(2);
    expect(bindings.find((b) => b.kind === 'figure')!.artifactId).toBe('fig_loss');
    expect(bindings.find((b) => b.kind === 'value')!.artifactId).toBe('acc');
  });

  it('testVerbatimRegionsSkipped', () => {
    const content = [
      '\\begin{verbatim}',
      '% acadus:figure id=should_not_match',
      '\\includegraphics{fake.pdf}',
      '\\acadusvalue{should_not_match}',
      '\\end{verbatim}',
      '',
      'Real binding: \\acadusvalue{acc}',
    ].join('\n');
    const bindings = parse(content);
    expect(bindings.map((b) => b.artifactId)).toEqual(['acc']);
    // Offsets after a masked region stay correct.
    expect(content.slice(bindings[0]!.startOffset, bindings[0]!.endOffset)).toBe(
      '\\acadusvalue{acc}',
    );
  });

  it('testCommentOnlyLineIsBinding', () => {
    const bindings = parse('% acadus:figure id=fig_loss\n\\includegraphics{figures/loss.pdf}');
    expect(bindings.map((b) => b.artifactId)).toEqual(['fig_loss']);
  });

  it('testFigureCommentWithNoIncludegraphicsIsIgnored', () => {
    expect(parse('% acadus:figure id=fig_loss\nSome text but no includegraphics')).toHaveLength(0);
  });

  it('testNoBindingsInPlainLatex', () => {
    const content = '\\documentclass{article}\n\\begin{document}\nHello world.\n\\end{document}';
    expect(parse(content)).toHaveLength(0);
  });

  it('testOptArgBindingDoesNotDuplicateCommentBinding', () => {
    const bindings = parse(
      '% acadus:figure id=fig_loss\n\\includegraphics[width=0.8\\textwidth,acadus=fig_loss]{figures/loss.pdf}',
    );
    expect(bindings).toHaveLength(1);
  });

  it('testValueMacroOffsets', () => {
    const content = 'The accuracy is \\acadusvalue{acc} on the test set.';
    const binding = parse(content, 'test.tex')[0]!;
    expect(content.slice(binding.startOffset, binding.endOffset)).toBe('\\acadusvalue{acc}');
  });

  it('testExtensionlessIncludegraphicsBinding (VectorFigureTest)', () => {
    const bindings = parse('% acadus:figure id=fig_loss\n\\includegraphics{figures/loss}');
    expect(bindings.map((b) => b.artifactId)).toEqual(['fig_loss']);
  });

  it('testParseGeneratedValuesContentCsname', () => {
    const values = parseGeneratedValuesContent(
      '\\expandafter\\def\\csname acadus@acc\\endcsname{92.40\\%}\n\\expandafter\\def\\csname acadus@f1\\endcsname{0.924}',
    );
    expect(values.get('acc')).toBe('92.40\\%');
    expect(values.get('f1')).toBe('0.924');
  });

  it('testParseGeneratedValuesContentNewcommand', () => {
    const values = parseGeneratedValuesContent(
      '\\newcommand{\\acadusAcc}{93.85\\%}\n\\newcommand{\\acadusLoss}{0.150}',
    );
    expect(values.get('acc')).toBe('93.85\\%');
    expect(values.get('loss')).toBe('0.150');
  });
});

describe('MAN-01 to MAN-04 details', () => {
  it('matches the id charset, optional whitespace, and ignores comments as non-special (a commented macro still counts)', () => {
    const content =
      '\\acadusvalue{acc} \\acadusvalue {f1} \\acadusvalue{my-id} \\acadusvalue{a.b}\n% \\acadusvalue{x}';
    const ids = parse(content).map((b) => b.artifactId);
    expect(ids).toEqual(['acc', 'f1', 'x']);
  });

  it('a comment binding spans from the percent sign to the closing brace of the include', () => {
    const content = 'a\n%   acadus:figure   id=f\n\n  \\includegraphics  {x.pdf} tail';
    const binding = parse(content)[0]!;
    expect(content.slice(binding.startOffset, binding.endOffset)).toBe(
      '%   acadus:figure   id=f\n\n  \\includegraphics  {x.pdf}',
    );
  });

  it('a comment followed by prose before the include has no binding', () => {
    expect(parse('% acadus:figure id=f\nSome prose.\n\\includegraphics{a.pdf}')).toHaveLength(0);
  });

  it('FIXED: a comment before an include with options keeps its binding when an option-less include comes later', () => {
    const content = [
      '% acadus:figure id=fig_a',
      '\\includegraphics[width=\\linewidth]{figures/a.pdf}',
      '',
      '\\includegraphics{b.pdf}',
    ].join('\n');
    const bindings = parse(content);
    expect(bindings.map((b) => b.artifactId)).toEqual(['fig_a']);
    expect(content.slice(bindings[0]!.startOffset, bindings[0]!.endOffset)).toBe(
      '% acadus:figure id=fig_a\n\\includegraphics[width=\\linewidth]{figures/a.pdf}',
    );
  });

  it('with an option-less include right after the comment and an optioned one later, the nearest wins', () => {
    const content =
      '% acadus:figure id=f\n\\includegraphics{a.pdf}\n\\includegraphics[width=1cm]{b.pdf}';
    const binding = parse(content)[0]!;
    expect(content.slice(binding.startOffset, binding.endOffset).endsWith('{a.pdf}')).toBe(true);
  });

  it('the option form skips an id already bound by a comment, and two option forms of one id both bind', () => {
    const bindings = parse(
      '\\includegraphics[acadus=x]{a.pdf}\n\\includegraphics[acadus=x]{b.pdf}',
    );
    expect(bindings).toHaveLength(2);
  });

  it('handles CRLF text and unicode before a binding without shifting offsets', () => {
    const content = 'Zürich 📈\r\nValue: \\acadusvalue{acc}\r\n';
    const binding = parse(content)[0]!;
    expect(content.slice(binding.startOffset, binding.endOffset)).toBe('\\acadusvalue{acc}');
  });

  it('does not treat \\verb or \\lstinline as verbatim (only the three environments are masked)', () => {
    const ids = parse('\\verb|\\acadusvalue{a}| \\lstinline|\\acadusvalue{b}|').map(
      (b) => b.artifactId,
    );
    expect(ids).toEqual(['a', 'b']);
  });

  it('masks lstlisting and minted environments', () => {
    const content = [
      '\\begin{lstlisting}\\acadusvalue{a}\\end{lstlisting}',
      '\\begin{minted}{python}\\acadusvalue{b}\\end{minted}',
      '\\acadusvalue{c}',
    ].join('\n');
    expect(parse(content).map((b) => b.artifactId)).toEqual(['c']);
  });

  it('an unterminated verbatim environment masks nothing', () => {
    expect(parse('\\begin{verbatim} \\acadusvalue{a}').map((b) => b.artifactId)).toEqual(['a']);
  });

  it('empty text has no bindings', () => {
    expect(parse('')).toEqual([]);
  });
});

describe('paragraphAround and valueMacroIdsIn (MAN-07)', () => {
  const text =
    'First \\acadusvalue{a} paragraph.\n\nSecond \\acadusvalue{b} and \\acadusvalue{c}.\nStill second.\n\nThird.';

  const around = (macro: string) => {
    const start = text.indexOf(macro);
    return paragraphAround(text, start, start + macro.length);
  };

  it('a macro in the middle yields exactly its paragraph', () => {
    const span = around('\\acadusvalue{b}')!;
    expect(span.text).toBe('Second \\acadusvalue{b} and \\acadusvalue{c}.\nStill second.');
    expect(text.slice(span.startOffset, span.endOffset)).toBe(span.text);
  });

  it('a macro in the first paragraph starts at offset 0', () => {
    const span = around('\\acadusvalue{a}')!;
    expect(span.startOffset).toBe(0);
    expect(span.text).toBe('First \\acadusvalue{a} paragraph.');
  });

  it('a macro in the last paragraph ends at the end of the text', () => {
    const last = 'One.\n\nTwo \\acadusvalue{z}.';
    const start = last.indexOf('\\acadusvalue{z}');
    const span = paragraphAround(last, start, start + 15)!;
    expect(span.endOffset).toBe(last.length);
    expect(span.text).toBe('Two \\acadusvalue{z}.');
  });

  it('a blank line is the only boundary: begin and end lines do not split', () => {
    const t = '\\begin{itemize}\n\\item \\acadusvalue{a}\n\\end{itemize}';
    const span = paragraphAround(t, t.indexOf('\\acadus'), t.indexOf('\\acadus') + 15)!;
    expect(span.text).toBe(t);
  });

  it('leading whitespace of the paragraph is trimmed', () => {
    const t = 'Intro.\n\n   \n  Indented \\acadusvalue{a}.';
    const start = t.indexOf('\\acadus');
    const span = paragraphAround(t, start, start + 15)!;
    expect(span.text).toBe('Indented \\acadusvalue{a}.');
  });

  it('CRLF blank lines and blank lines with spaces end a paragraph (differs from Kotlin)', () => {
    for (const eol of ['\r\n', '\n']) {
      const t = `Before.${eol}  ${eol}Mid \\acadusvalue{a} text.${eol}\t${eol}After.`;
      const start = t.indexOf('\\acadus');
      const span = paragraphAround(t, start, start + 15)!;
      expect(span.text).toBe('Mid \\acadusvalue{a} text.');
      expect(t.slice(span.startOffset, span.endOffset)).toBe(span.text);
    }
  });

  it('CRLF text without a blank line has no boundary and runs to the end', () => {
    const t = 'A \\acadusvalue{a}\r\nstill the same paragraph';
    const span = paragraphAround(t, 2, 17)!;
    expect(span.text).toBe(t);
  });

  it('returns nothing for offsets outside the text and for an empty span', () => {
    expect(paragraphAround('abc', -1, 2)).toBeUndefined();
    expect(paragraphAround('abc', 0, 9)).toBeUndefined();
    expect(paragraphAround('abc', 2, 2)).toBeUndefined();
    expect(paragraphAround('abc', 3, 2)).toBeUndefined();
  });

  it('valueMacroIdsIn lists distinct ids in order of appearance', () => {
    expect(valueMacroIdsIn('\\acadusvalue{b} \\acadusvalue{a} \\acadusvalue{b}')).toEqual([
      'b',
      'a',
    ]);
    expect(valueMacroIdsIn('none')).toEqual([]);
  });
});

describe('LaTeXBindingParser over files (Documents seam)', () => {
  it('testMultiFileBindings', async () => {
    const ctx = latexWorkspace({
      'paper/main.tex':
        '\\documentclass{article}\n\\usepackage{acadus}\n\\begin{document}\n\\input{paper/sections/results}\n\\end{document}',
      'paper/sections/results.tex':
        '\\section{Results}\n% acadus:figure id=fig_loss\n\\includegraphics{figures/loss.pdf}\n\nThe accuracy is \\acadusvalue{acc}.',
    });
    const result = await new LaTeXBindingParser(ctx.workspace).parseAll();
    const values = result.bindings.filter((b) => b.kind === 'value');
    const figures = result.bindings.filter((b) => b.kind === 'figure');
    expect(figures[0]!.artifactId).toBe('fig_loss');
    expect(values[0]!.artifactId).toBe('acc');
    expect(values[0]!.manuscriptPath).toBe('paper/sections/results.tex');
    expect(result.problems).toEqual([]);
  });

  it('testGeneratedValuesFilePopulatesRenderedText', async () => {
    const ctx = latexWorkspace({
      'paper/main.tex': 'The accuracy is \\acadusvalue{acc}.\n',
      'acadus-values.tex': '\\expandafter\\def\\csname acadus@acc\\endcsname{93.85\\%}\n',
    });
    const result = await new LaTeXBindingParser(ctx.workspace).parseAll();
    const values = result.bindings.filter((b) => b.kind === 'value');
    expect(values).toHaveLength(1);
    expect(values[0]).toMatchObject({ artifactId: 'acc', renderedText: '93.85%' });
  });

  it('testGeneratedValuesFileFollowsTheConfiguredPath', async () => {
    const ctx = latexWorkspace({
      'paper/main.tex': 'The accuracy is \\acadusvalue{acc}.\n',
      'acadus-values.tex': '\\expandafter\\def\\csname acadus@acc\\endcsname{1.00}\n',
      'paper/generated/values.tex': '\\expandafter\\def\\csname acadus@acc\\endcsname{0.42}\n',
    });
    await ctx.platform.settings.update(
      'acadus.latex.generatedValuesPath',
      'paper/generated/values.tex',
      'workspace',
    );
    const result = await new LaTeXBindingParser(ctx.workspace).parseAll();
    expect(result.bindings.find((b) => b.kind === 'value')!.renderedText).toBe('0.42');
  });

  it('reads unsaved editor text through Documents, with offsets in the normalised text', async () => {
    const ctx = latexWorkspace({ 'paper/main.tex': 'on disk\r\n' });
    await ctx.platform.documents.open(ctx.abs('paper/main.tex'));
    ctx.platform.documents.typeInto(ctx.abs('paper/main.tex'), 'line\r\nValue \\acadusvalue{acc}');
    const parser = new LaTeXBindingParser(ctx.workspace);
    const { bindings } = await parser.parseFile(ctx.abs('paper/main.tex'));
    expect(bindings).toHaveLength(1);
    const text = await ctx.platform.documents.readText(ctx.abs('paper/main.tex'));
    expect(text.slice(bindings[0]!.startOffset, bindings[0]!.endOffset)).toBe('\\acadusvalue{acc}');
    expect(bindings[0]!.startOffset).toBe(11); // CRLF counted as one character
  });

  it('an unreadable file gives one problem and no bindings', async () => {
    const ctx = latexWorkspace({});
    const result = await new LaTeXBindingParser(ctx.workspace).parseFile(
      ctx.abs('paper/missing.tex'),
    );
    expect(result.bindings).toEqual([]);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]!.message).toMatch(/^Failed to read: /);
    expect(result.problems[0]!.file).toBe('/project/paper/missing.tex');
  });

  it('a missing values file leaves rendered text empty, a malformed one is read leniently', async () => {
    const ctx = latexWorkspace({
      'paper/main.tex': '\\acadusvalue{acc}',
      'acadus-values.tex': 'garbage {{{',
    });
    const result = await new LaTeXBindingParser(ctx.workspace).parseAll();
    expect(result.bindings[0]!.renderedText).toBeNull();
  });

  it('createIfAvailable is undefined without a tex file', async () => {
    const empty = latexWorkspace({ 'notes.md': 'x' });
    expect(await LaTeXBindingParser.createIfAvailable(empty.workspace)).toBeUndefined();
    const withTex = latexWorkspace({ 'a.tex': 'x' });
    expect(await LaTeXBindingParser.createIfAvailable(withTex.workspace)).toBeInstanceOf(
      LaTeXBindingParser,
    );
  });

  it('rangeFor needs a valid span; acceptsFile checks the extension case-insensitively', () => {
    const ctx = latexWorkspace();
    const parser = new LaTeXBindingParser(ctx.workspace);
    const binding = {
      artifactId: 'a',
      manuscriptPath: 'a.tex',
      kind: 'value' as const,
      startOffset: 3,
      endOffset: 9,
    };
    expect(parser.rangeFor(binding)).toEqual({ start: 3, end: 9 });
    expect(parser.rangeFor({ ...binding, startOffset: -1 })).toBeUndefined();
    expect(parser.rangeFor({ ...binding, endOffset: 3 })).toBeUndefined();
    expect(parser.acceptsFile('/p/A.TEX')).toBe(true);
    expect(parser.acceptsFile('/p/a.sty')).toBe(false);
  });

  it('handles a path with spaces and unicode in the project-relative binding path', async () => {
    const ctx = latexWorkspace({ 'my paper/Kapitel ü/results.tex': '\\acadusvalue{acc}' });
    const { bindings } = await new LaTeXBindingParser(ctx.workspace).parseAll();
    expect(bindings[0]!.manuscriptPath).toBe('my paper/Kapitel ü/results.tex');
  });
});
