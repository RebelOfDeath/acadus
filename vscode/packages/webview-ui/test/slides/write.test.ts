import { describe, expect, it } from 'vitest';
import { parseDeck } from '../../src/slides/engine';
import {
  caret,
  deleteBackward,
  format,
  indent,
  insertText,
  lengthOf,
  remove,
  setList,
  split,
  type TextDoc,
} from '../../src/slides/text/doc';
import { readDoc, writeDoc } from '../../src/slides/text/write';

const open = (body: string) => {
  const source = `\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{T}\n${body}\n\\end{frame}\n\\end{document}\n`;
  const element = parseDeck(source).slides[0]!.elements[0]!;
  const doc = readDoc(source, element);
  const write = (next: TextDoc) => {
    let text = source;
    for (const { range, text: value } of [...writeDoc(source, element, next)].sort(
      (a, b) => b.range.from - a.range.from,
    ))
      text = text.slice(0, range.from) + value + text.slice(range.to);
    return text.slice(text.indexOf('{T}\n') + 4, text.indexOf('\n\\end{frame}'));
  };
  return { source, element, doc, write, end: (line: number) => lengthOf(doc.lines[line]!) };
};

const LIST = String.raw`  \begin{itemize}[<+->]
    \item First   % why
    \item<3-> Second \textbf{bold}
      \begin{enumerate}
      \item One
      \item  Two
      \end{enumerate}
    \item[x] Third
    \pause
    \item
  \end{itemize}`;

describe('the text of elements', () => {
  it('reads items with their levels', () => {
    const { doc } = open(LIST);
    expect(doc.lines.map((l) => [l.level, l.ordered])).toEqual([
      [1, false],
      [1, false],
      [2, true],
      [2, true],
      [1, false],
      [1, false],
    ]);
  });

  it.each([LIST, 'One\n\n  Two \\\\ more', '\\begin{center}\n  Mid \\emph{x}\n\\end{center}', 'a'])(
    'changes nothing without an edit in %j',
    (body) => {
      const { source, element, doc, write } = open(body);
      expect(writeDoc(source, element, doc)).toEqual([]);
      expect(write(doc)).toBe(body);
    },
  );

  it('changes only the item that was typed in', () => {
    const { doc, write } = open(LIST);
    expect(write(insertText(doc, caret(3, 3), '!').doc)).toBe(LIST.replace('Two', 'Two!'));
    expect(write(insertText(doc, caret(5, 0), 'Last').doc)).toBe(
      LIST.replace(/\\item\n {2}\\end/, '\\item Last\n  \\end'),
    );
  });

  it('adds an item with Enter', () => {
    const { doc, write, end } = open(LIST);
    const next = split(doc, caret(1, end(1)));
    expect(write(insertText(next.doc, next.selection, 'New').doc)).toBe(
      LIST.replace('\\textbf{bold}', '\\textbf{bold}\n    \\item<3-> New'),
    );
    const last = split(doc, caret(3, end(3)));
    expect(write(insertText(last.doc, last.selection, 'Three').doc)).toBe(
      LIST.replace('Two', 'Two\n      \\item Three'),
    );
  });

  it('moves items in and out', () => {
    const { doc, write } = open(
      '\\begin{itemize}\n  \\item A\n  \\item B\n  \\item C\n\\end{itemize}',
    );
    const inside = indent(doc, caret(1, 0), 1);
    const text =
      '\\begin{itemize}\n  \\item A\n  \\begin{itemize}\n    \\item B\n  \\end{itemize}\n  \\item C\n\\end{itemize}';
    expect(write(inside.doc)).toBe(text);
    const again = open(text);
    expect(again.write(indent(again.doc, caret(1, 0), -1).doc)).toBe(
      '\\begin{itemize}\n  \\item A\n  \\item B\n  \\item C\n\\end{itemize}',
    );
  });

  it('removes items and keeps a pause', () => {
    const { doc, write } = open(LIST);
    const next = remove(doc, { anchor: { line: 1, at: 0 }, focus: { line: 4, at: 0 } });
    expect(write(next.doc)).toBe(String.raw`  \begin{itemize}[<+->]
    \item First   % why
    \item[x] Third
    \pause
    \item
  \end{itemize}`);
  });

  it('joins an item with the one before it', () => {
    const { doc, write } = open('\\begin{itemize}\n  \\item A\n  \\item B\n\\end{itemize}');
    expect(write(deleteBackward(doc, caret(1, 0)).doc)).toBe(
      '\\begin{itemize}\n  \\item AB\n\\end{itemize}',
    );
  });

  it('makes a list of paragraphs, and paragraphs of a list', () => {
    const { doc, write, end } = open('  One \\alert{x}');
    const two = insertText(split(doc, caret(0, end(0))).doc, caret(1, 0), 'Two').doc;
    expect(write(two)).toBe('  One \\alert{x}\n\n  Two');
    const list = setList(two, { anchor: { line: 0, at: 0 }, focus: { line: 1, at: 0 } }, 'bullets');
    expect(write(list.doc)).toBe(
      '  \\begin{itemize}\n    \\item One \\alert{x}\n    \\item Two\n  \\end{itemize}',
    );
    const items = open('\\begin{itemize}\n  \\item A\n  \\item B\n\\end{itemize}');
    const all = { anchor: { line: 0, at: 0 }, focus: { line: 1, at: 1 } };
    expect(items.write(setList(items.doc, all, 'none').doc)).toBe('A\n\nB');
    expect(items.write(setList(items.doc, all, 'numbers').doc)).toBe(
      '\\begin{enumerate}\n  \\item A\n  \\item B\n\\end{enumerate}',
    );
  });

  it('formats across items', () => {
    const { doc, write } = open('\\begin{itemize}\n  \\item ab\n  \\item cd\n\\end{itemize}');
    const range = { anchor: { line: 0, at: 1 }, focus: { line: 1, at: 1 } };
    expect(write(format(doc, range, 'bold', 'textbf').doc)).toBe(
      '\\begin{itemize}\n  \\item a\\textbf{b}\n  \\item \\textbf{c}d\n\\end{itemize}',
    );
  });

  it('refuses to move items around LaTeX it does not know, but edits their text', () => {
    const body = '\\begin{itemize}\n  \\item A\n  \\foo{x}\n  \\only<2>{\\item B}\n\\end{itemize}';
    const { doc, write } = open(body);
    expect(write(insertText(doc, caret(1, 1), '!').doc)).toBe(body.replace('B}', 'B!}'));
    expect(() => write(split(doc, caret(0, 1)).doc)).toThrow(/between the items/);
  });
});
