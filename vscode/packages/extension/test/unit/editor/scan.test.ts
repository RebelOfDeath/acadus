import { describe, expect, it } from 'vitest';
import {
  bindingAt,
  commentStartIn,
  firstBindingOnLine,
  lineHasIncludegraphics,
  scanBindings,
} from '../../../src/editor/scan';

function ids(text: string): string[] {
  return scanBindings(text).map((span) => `${span.kind}:${span.id}`);
}

describe('scanBindings', () => {
  it('finds value macros with their whole text and figure comments through the end of the line', () => {
    const text =
      'Accuracy \\acadusvalue{acc}.\n  % acadus:figure id=fig_loss\n\\includegraphics{x.pdf}\n';
    const spans = scanBindings(text);
    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual([
      '\\acadusvalue{acc}',
      '% acadus:figure id=fig_loss',
    ]);
    expect(spans.map((s) => s.kind)).toEqual(['value', 'figure']);
  });

  it('accepts spaces after the macro name and a comment with several percent signs', () => {
    expect(ids('\\acadusvalue {a1}\n%% acadus:figure id=b2\n%acadus:figure   id=c3')).toEqual([
      'value:a1',
      'figure:b2',
      'figure:c3',
    ]);
  });

  it('ignores text that merely mentions the macro (TeXiFy PSI test scenarios)', () => {
    expect(ids('Use \\texttt{\\textbackslash acadusvalue} to bind values.')).toEqual([]);
    expect(ids('\\acadusvalue{}')).toEqual([]);
    expect(ids('\\acadusvalue{not valid}')).toEqual([]);
    expect(ids('\\myacadusvalue{x} and acadusvalue{y}')).toEqual([]);
    expect(ids('line break \\\\\\acadusvalue{z}')).toEqual([]);
  });

  it('skips macros inside comments and a figure comment whose percent sign is escaped', () => {
    expect(ids('text % see \\acadusvalue{acc} here\n')).toEqual([]);
    expect(ids('50\\% acadus:figure id=nope')).toEqual([]);
    expect(ids('\\\\% acadus:figure id=yes')).toEqual(['figure:yes']);
  });

  it('skips verbatim, lstlisting and minted environments and keeps offsets', () => {
    const text =
      '\\begin{verbatim}\n\\acadusvalue{hidden}\n\\end{verbatim}\n\\acadusvalue{shown}\n' +
      '\\begin{minted}{python}\n% acadus:figure id=hidden2\n\\end{minted}';
    const spans = scanBindings(text);
    expect(spans.map((s) => s.id)).toEqual(['shown']);
    expect(text.slice(spans[0]?.start, spans[0]?.end)).toBe('\\acadusvalue{shown}');
  });

  it('counts offsets in the text as it is, so CRLF documents need no conversion', () => {
    const text = 'a\r\n% acadus:figure id=f\r\nb \\acadusvalue{v}\r\n';
    const spans = scanBindings(text);
    expect(text.slice(spans[0]?.start, spans[0]?.end)).toBe('% acadus:figure id=f');
    expect(text.slice(spans[1]?.start, spans[1]?.end)).toBe('\\acadusvalue{v}');
  });

  it('returns nothing for an empty text, a text without the word, and one that is too long', () => {
    expect(scanBindings('')).toEqual([]);
    expect(scanBindings('plain')).toEqual([]);
    expect(scanBindings(`\\acadusvalue{a}${'x'.repeat(5 * 1024 * 1024)}`)).toEqual([]);
  });

  it('handles a macro at the very start and the very end of the text', () => {
    expect(ids('\\acadusvalue{a}')).toEqual(['value:a']);
    expect(ids('x\\acadusvalue{b}')).toEqual(['value:b']);
  });

  it('returns the spans in document order whatever their kind', () => {
    expect(ids('\\acadusvalue{a}\n% acadus:figure id=b\n\\acadusvalue{c}')).toEqual([
      'value:a',
      'figure:b',
      'value:c',
    ]);
  });
});

describe('bindingAt', () => {
  it('finds the span that holds an offset, ends included', () => {
    const spans = scanBindings('ab \\acadusvalue{x} cd');
    expect(bindingAt(spans, 2)).toBeUndefined();
    expect(bindingAt(spans, 3)?.id).toBe('x');
    expect(bindingAt(spans, 18)?.id).toBe('x');
    expect(bindingAt(spans, 19)).toBeUndefined();
  });
});

describe('firstBindingOnLine', () => {
  it('prefers the figure comment, as the Kotlin actions do', () => {
    expect(firstBindingOnLine('% acadus:figure id=a \\acadusvalue{b}')?.id).toBe('a');
    expect(firstBindingOnLine('x \\acadusvalue{b}')?.id).toBe('b');
    expect(firstBindingOnLine('nothing')).toBeUndefined();
  });
});

describe('lineHasIncludegraphics', () => {
  it('matches the Kotlin regex', () => {
    expect(lineHasIncludegraphics('\\includegraphics{a.pdf}')).toBe(true);
    expect(lineHasIncludegraphics('  \\includegraphics[width=\\linewidth]{figs/a.pdf}')).toBe(true);
    expect(lineHasIncludegraphics('\\includegraphics')).toBe(false);
    expect(lineHasIncludegraphics('% a comment')).toBe(false);
  });
});

describe('commentStartIn', () => {
  it('honours escapes by the parity of the backslash run', () => {
    expect(commentStartIn('a % b', 0, 5)).toBe(2);
    expect(commentStartIn('a \\% b', 0, 6)).toBe(-1);
    expect(commentStartIn('a \\\\% b', 0, 7)).toBe(4);
  });
});
