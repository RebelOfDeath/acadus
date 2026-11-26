import { describe, expect, it } from 'vitest';
import {
  combineToggles,
  findEnclosingOpenBrace,
  findMatchingBrace,
  needsUrl,
  type OffsetSelection,
  type StyleCommand,
  toggleLink,
  toggleStyle,
  type ToggleResult,
} from '../../../src/editor/toggles';

/** The text with `<selection>..</selection>` and `<caret>` markers removed, and the selection they stood for. */
function parse(marked: string): { text: string; selection: OffsetSelection } {
  const open = marked.indexOf('<selection>');
  if (open >= 0) {
    const text = marked.replace('<selection>', '').replace('</selection>', '');
    const end = marked.indexOf('</selection>') - '<selection>'.length;
    return { text, selection: { start: open, end } };
  }
  const caret = marked.indexOf('<caret>');
  if (caret < 0) throw new Error('no marker');
  return { text: marked.replace('<caret>', ''), selection: { start: caret, end: caret } };
}

function apply(text: string, result: ToggleResult): string {
  let out = text;
  for (const edit of [...result.edits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.newText + out.slice(edit.end);
  }
  return out;
}

/** The text after the toggle, with the selection marked again. */
function style(marked: string, command: StyleCommand): string {
  const { text, selection } = parse(marked);
  return show(text, toggleStyle(text, selection, command));
}

function show(text: string, result: ToggleResult): string {
  const after = apply(text, result);
  const { start, end } = result.selection;
  return start === end
    ? `${after.slice(0, start)}<caret>${after.slice(start)}`
    : `${after.slice(0, start)}<selection>${after.slice(start, end)}</selection>${after.slice(end)}`;
}

function link(marked: string, url?: string): string {
  const { text, selection } = parse(marked);
  const result = toggleLink(text, selection, url);
  if (needsUrl(result)) throw new Error('asked for a URL');
  return show(text, result);
}

/** The Kotlin cases of LatexInlineStyleActionTest, with the document text and the selection after. */
describe('LatexInlineStyleActionTest', () => {
  it('testBoldWrapsSelection', () => {
    expect(style('hello <selection>world</selection> end', 'textbf')).toBe(
      'hello \\textbf{<selection>world</selection>} end',
    );
  });

  it('testBoldUnwrapsInnerSelectionOfAlreadyBoldedText', () => {
    const { text, selection } = parse('hello \\textbf{<selection>world</selection>} end');
    expect(apply(text, toggleStyle(text, selection, 'textbf'))).toBe('hello world end');
  });

  it('testBoldUnwrapsWhenWholeMacroSelected', () => {
    const { text, selection } = parse('hello <selection>\\textbf{world}</selection> end');
    const result = toggleStyle(text, selection, 'textbf');
    expect(apply(text, result)).toBe('hello world end');
    expect(show(text, result)).toBe('hello <selection>world</selection> end');
  });

  it('testItalicWrapsSelection', () => {
    const { text, selection } = parse('<selection>word</selection>');
    expect(apply(text, toggleStyle(text, selection, 'textit'))).toBe('\\textit{word}');
  });

  it('testUnderlineTogglesBackAndForth', () => {
    const { text, selection } = parse('<selection>word</selection>');
    const wrapped = toggleStyle(text, selection, 'underline');
    expect(apply(text, wrapped)).toBe('\\underline{word}');
    // The selection stays on the inner text, so a second press unwraps it.
    const again = apply(text, wrapped);
    expect(apply(again, toggleStyle(again, wrapped.selection, 'underline'))).toBe('word');
  });

  it('testLinkWrapsSelectionWithGivenUrl (unwraps a selection inside an existing link)', () => {
    const { text, selection } = parse(
      'hello \\href{https://example.com}{<selection>world</selection>} end',
    );
    const result = toggleLink(text, selection, undefined);
    expect(needsUrl(result)).toBe(false);
    expect(apply(text, result as ToggleResult)).toBe('hello world end');
  });

  it('testBoldUnwrapsWhenCaretInsideWithNoSelection', () => {
    const { text, selection } = parse('hello \\textbf{wo<caret>rld} end');
    expect(apply(text, toggleStyle(text, selection, 'textbf'))).toBe('hello world end');
  });

  it('testBoldUnwrapsWhenSelectionIsSubsetOfInnerText', () => {
    const { text, selection } = parse('hello \\textbf{w<selection>orl</selection>d} end');
    const result = toggleStyle(text, selection, 'textbf');
    expect(apply(text, result)).toBe('hello world end');
    expect(show(text, result)).toBe('hello w<selection>orl</selection>d end');
  });

  it('testBoldDoesNotNestWhenRetoggledWithoutSelection', () => {
    const { text, selection } = parse('hello \\textbf{world<caret>} end');
    const after = apply(text, toggleStyle(text, selection, 'textbf'));
    expect(after).toBe('hello world end');
    expect(after).not.toContain('\\textbf{\\textbf');
  });

  it('testLinkUnwrapsWhenCaretInsideWithNoSelection', () => {
    const { text, selection } = parse('hello \\href{https://example.com}{wo<caret>rld} end');
    const result = toggleLink(text, selection, undefined) as ToggleResult;
    expect(apply(text, result)).toBe('hello world end');
    expect(show(text, result)).toBe('hello wo<caret>rld end');
  });
});

describe('toggleStyle', () => {
  it('inserts an empty command at a caret and puts the caret between the braces', () => {
    expect(style('a <caret>b', 'textbf')).toBe('a \\textbf{<caret>}b');
    expect(style('<caret>', 'textit')).toBe('\\textit{<caret>}');
  });

  it('wraps again for a caret inside another command inside the bold group (the innermost group counts)', () => {
    const { text, selection } = parse('\\textbf{a \\emph{b<caret>} c}');
    expect(apply(text, toggleStyle(text, selection, 'textbf'))).toBe(
      '\\textbf{a \\emph{b\\textbf{}} c}',
    );
  });

  it('keeps the quirk that a selection from one macro to another unwraps', () => {
    const { text, selection } = parse('<selection>\\textbf{a} b \\textbf{c}</selection>');
    expect(apply(text, toggleStyle(text, selection, 'textbf'))).toBe('a} b \\textbf{c');
  });

  it('does not treat a command of another kind as the wrap', () => {
    const { text, selection } = parse('\\textit{wo<caret>rld}');
    expect(apply(text, toggleStyle(text, selection, 'textbf'))).toBe('\\textit{wo\\textbf{}rld}');
  });

  it('does not unwrap when the closing brace lies before the selection end', () => {
    const { text, selection } = parse('\\textbf{ab<selection>c}d</selection>');
    expect(apply(text, toggleStyle(text, selection, 'textbf'))).toBe('\\textbf{ab\\textbf{c}d}');
  });

  it('wraps at the start and the end of the text', () => {
    const { text, selection } = parse('<selection>x</selection>');
    expect(apply(text, toggleStyle(text, selection, 'textbf'))).toBe('\\textbf{x}');
    expect(style('<caret>x', 'textbf')).toBe('\\textbf{<caret>}x');
  });

  it('works with CRLF line endings and with unicode', () => {
    const { text, selection } = parse('a\r\n<selection>wörld \u{1F600}</selection>\r\nb');
    const result = toggleStyle(text, selection, 'textbf');
    expect(apply(text, result)).toBe('a\r\n\\textbf{wörld \u{1F600}}\r\nb');
    expect(text.slice(result.selection.start, result.selection.end)).not.toBe('');
  });

  it('unwraps a wrap that spans lines', () => {
    const { text, selection } = parse('\\textbf{one\ntw<caret>o}');
    expect(apply(text, toggleStyle(text, selection, 'textbf'))).toBe('one\ntwo');
  });

  it('shifts the caret left by the prefix length when it unwraps around it', () => {
    const { text, selection } = parse('\\textbf{ab<caret>c}');
    expect(show(text, toggleStyle(text, selection, 'textbf'))).toBe('ab<caret>c');
  });
});

describe('toggleLink', () => {
  it('asks for a URL when it has to wrap, and wraps the selection with the answer', () => {
    const { text, selection } = parse('hello <selection>world</selection> end');
    expect(needsUrl(toggleLink(text, selection, undefined))).toBe(true);
    expect(link('hello <selection>world</selection> end', 'https://example.com')).toBe(
      'hello \\href{https://example.com}{<selection>world</selection>} end',
    );
  });

  it('inserts an empty link at a caret and puts the caret before the last brace', () => {
    expect(link('a <caret>b', 'https://x.org')).toBe('a \\href{https://x.org}{<caret>}b');
  });

  it('unwraps a whole link that is selected, and keeps the text selected', () => {
    expect(link('x <selection>\\href{https://x.org}{some words}</selection> y')).toBe(
      'x <selection>some words</selection> y',
    );
  });

  it('unwraps a link in which the caret sits, dropping the URL', () => {
    expect(link('\\href{https://x.org}{wo<caret>rd}')).toBe('wo<caret>rd');
  });

  it('looks back at most 2000 characters for the prefix, so an enormous URL is not recognised', () => {
    const url = `https://x.org/${'a'.repeat(2100)}`;
    const { text, selection } = parse(`\\href{${url}}{wor<caret>d}`);
    expect(needsUrl(toggleLink(text, selection, undefined))).toBe(true);
    const near = parse(`\\href{https://x.org/${'a'.repeat(100)}}{wor<caret>d}`);
    expect(needsUrl(toggleLink(near.text, near.selection, undefined))).toBe(false);
  });

  it('does not treat a link with a nested brace in the URL as a link', () => {
    const { text, selection } = parse('\\href{a{b}c}{te<caret>xt}');
    expect(needsUrl(toggleLink(text, selection, undefined))).toBe(true);
  });

  it('unwraps a whole link whose text has a line break', () => {
    expect(link('<selection>\\href{u}{a\nb}</selection>')).toBe('<selection>a\nb</selection>');
  });
});

describe('brace scans', () => {
  it('finds the enclosing open brace and its match', () => {
    const text = 'a {b {c} d} e';
    expect(findEnclosingOpenBrace(text, 8)).toBe(2);
    expect(findEnclosingOpenBrace(text, 6)).toBe(5);
    expect(findEnclosingOpenBrace(text, 1)).toBeUndefined();
    expect(findMatchingBrace(text, 2)).toBe(10);
    expect(findMatchingBrace('{unclosed', 0)).toBeUndefined();
  });
});

describe('combineToggles (several cursors)', () => {
  it('wraps every selection and shifts the later selections by the earlier edits', () => {
    const text = 'aa bb cc';
    const selections: OffsetSelection[] = [
      { start: 0, end: 2 },
      { start: 6, end: 8 },
    ];
    const results = selections.map((s) => toggleStyle(text, s, 'textbf'));
    const combined = combineToggles(results);
    let out = text;
    for (const edit of [...combined.edits].sort((a, b) => b.start - a.start)) {
      out = out.slice(0, edit.start) + edit.newText + out.slice(edit.end);
    }
    expect(out).toBe('\\textbf{aa} bb \\textbf{cc}');
    const [first, second] = combined.selections;
    expect(out.slice(first?.start, first?.end)).toBe('aa');
    expect(out.slice(second?.start, second?.end)).toBe('cc');
  });

  it('applies two carets in the same group once', () => {
    const text = '\\textbf{ab cd}';
    const results = [
      toggleStyle(text, { start: 10, end: 10 }, 'textbf'),
      toggleStyle(text, { start: 12, end: 12 }, 'textbf'),
    ];
    const combined = combineToggles(results);
    expect(combined.edits).toHaveLength(2);
    expect(combined.selections[1]).toBeUndefined();
  });

  it('gives no edits when nothing changed', () => {
    expect(combineToggles([undefined])).toEqual({ edits: [], selections: [undefined] });
  });
});
