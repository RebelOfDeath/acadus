// @vitest-environment happy-dom
import { render } from 'preact';
import { afterEach, describe, expect, it } from 'vitest';
import { parseDeck } from '../../src/slides/engine';
import type { TextDoc } from '../../src/slides/text/doc';
import { RichText, type TextField } from '../../src/slides/text/RichText';
import { readDoc, writeDoc } from '../../src/slides/text/write';
import { sameDoc } from '../../src/slides/text/doc';

const SOURCE = String.raw`\documentclass{beamer}
\begin{document}
\begin{frame}{T}
  \begin{itemize}
    \item  First   \textbf{bold}  point
    \item Second point with \acadusvalue{acc} % why
  \end{itemize}
\end{frame}
\end{document}
`;

let field: TextField;
let root: HTMLElement;
let start: TextDoc;

function open(): void {
  const element = parseDeck(SOURCE).slides[0]!.elements[0]!;
  start = readDoc(SOURCE, element);
  root = document.createElement('div');
  document.body.append(root);
  render(
    <RichText
      doc={start}
      look={{ values: new Map(), color: () => undefined, alertColor: '' }}
      label="Text"
      lists
      onReady={(next) => {
        if (next) field = next;
      }}
      onFinish={() => undefined}
    />,
    root,
  );
}

const editable = () => root.querySelector('[contenteditable]')!;
const input = (inputType: string, data?: string) =>
  editable().dispatchEvent(
    Object.assign(new Event('beforeinput', { bubbles: true, cancelable: true }), {
      inputType,
      data: data ?? null,
      getTargetRanges: () => [],
    }),
  );
const type = (text: string) => {
  for (const char of text) input('insertText', char);
};
const text = () =>
  field.doc.lines.map((line) => line.atoms.map((atom) => atom.src).join('')).join('|');
const written = () => writeDoc(SOURCE, parseDeck(SOURCE).slides[0]!.elements[0]!, field.doc);

afterEach(() => {
  render(null, root);
  root.remove();
});

describe('undo in the text field', () => {
  /** Puts the caret into the second item, as an arrow key would. */
  const caretIn = (at: number) => {
    field.selection.anchor = field.selection.focus = { line: 1, at };
    // The browser knows of it too, as the field asks it before each input.
    field.focus();
  };

  it('takes a word back with the space before it', () => {
    open();
    caretIn(4);
    const before = text();
    type(' new');
    expect(text()).not.toBe(before);
    input('historyUndo');
    expect(text()).toBe(before);
    expect(sameDoc(field.doc, start)).toBe(true);
    expect(written()).toEqual([]);
  });

  it('goes word by word', () => {
    open();
    caretIn(0);
    type('one two  three ');
    input('historyUndo');
    expect(text()).toContain('one two  three');
    expect(text()).not.toContain('three ');
    input('historyUndo');
    expect(text()).toMatch(/one twoSecond/);
    input('historyRedo');
    expect(text()).toContain('one two  three');
  });

  it('restores the text and leaves the source alone after any typing', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 60; round++) {
      open();
      const steps = 1 + random(25);
      for (let i = 0; i < steps; i++) {
        const action = random(9);
        if (action < 5) type(['a', ' ', ' new', 'x y ', '%', '  ', '{'][random(7)]!);
        else if (action === 5) input('insertParagraph');
        else if (action === 6) input('deleteContentBackward');
        else if (action === 7) input('deleteContentForward');
        else field.setFormat('bold', random(2) ? 'textbf' : undefined);
      }
      const end = field.doc;
      for (let i = 0; i < 200; i++) input('historyUndo');
      expect(sameDoc(field.doc, start)).toBe(true);
      expect(written()).toEqual([]);
      for (let i = 0; i < 200; i++) input('historyRedo');
      expect(sameDoc(field.doc, end)).toBe(true);
      render(null, root);
    }
  });
});
