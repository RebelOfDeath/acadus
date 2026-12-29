import { describe, expect, it } from 'vitest';
import {
  applyFormat,
  type Atom,
  charAtom,
  commonFormat,
  contextAt,
  indexAt,
  type Line,
  parseInline,
  plainText,
  readLine,
  removeRange,
  valueAtom,
  visibleLength,
  writeLine,
} from '../../src/slides/text/inline';

const insert = (line: Line, offset: number, text: string): Line => {
  const at = indexAt(line.atoms, offset);
  const context = contextAt(line.atoms, at);
  return {
    ...line,
    atoms: [
      ...line.atoms.slice(0, at),
      ...[...text].map((c) => charAtom(c, context)),
      ...line.atoms.slice(at),
    ],
  };
};
const typed = (source: string, offset: number, text: string) =>
  writeLine(insert(readLine(source), offset, text));
const formatted = (source: string, from: number, to: number, ...rest: [never, string?]) => {
  const line = readLine(source);
  return writeLine({ ...line, atoms: applyFormat(line.atoms, from, to, rest[0], rest[1]) });
};

const SOURCES = [
  'Plain text',
  '  Two  words\n    on two lines ',
  String.raw`\textbf{Bold} and \emph{it\textbf{al}ic} text`,
  String.raw`{\bfseries\color{red} Red} rest`,
  String.raw`\centering\Large Hello \\[2mm] world`,
  String.raw`50\% of \$5 \& a\_b -- c --- d \ldots e \ldots{} f`,
  String.raw`G\"odel, caf\'e, \c{c}a, \v{s}, Erd\H{o}s, na\"{\i}ve`,
  String.raw`Accuracy is \acadusvalue{accuracy}\,\% and $x_1 < \frac{1}{2}$.`,
  String.raw`\only<2->{Later} \alert<3>{now} \href{https://a.org/x\%20y}{a link}~here`,
  String.raw`\unknown[opt]{arg}<2-> \foo bar \verb|a_b%c| x`,
  'a % a comment\n b',
  String.raw`\textbf{a}\textbf{b} {} {x} \dots{}`,
  String.raw`broken \textbf{open $x`,
  String.raw`\begin{tabular}{l} a \\ b \end{tabular} tail`,
  String.raw`\[ x^2 \] then \( y \)`,
  "``quoted'' and `one'",
  '',
  '   ',
];

describe('reading and writing a line', () => {
  it.each(SOURCES)('writes %j back as it was', (source) => {
    expect(writeLine(readLine(source))).toBe(source);
  });

  it.each(SOURCES)('changes nothing around a typed character in %j', (source) => {
    const length = visibleLength(readLine(source).atoms);
    for (let at = 0; at <= length; at++) {
      const result = typed(source, at, 'Q');
      const backs = [result.replace('Q', ''), result.replace('{}Q', ''), result.replace('Q{}', '')];
      expect(backs, `at ${at}: ${result}`).toContain(source);
      // Taking the character out again gives the first text.
      const line = readLine(result);
      if (!source.startsWith('broken'))
        expect(plainText(line.atoms).replace('Q', '')).toBe(plainText(readLine(source).atoms));
    }
  });

  it('shows symbols, accents and ligatures as characters', () => {
    expect(plainText(parseInline(SOURCES[5]!))).toBe(
      '50% of $5 & a_b \u2013 c \u2014 d \u2026e \u2026 f',
    );
    expect(plainText(parseInline(SOURCES[6]!))).toBe(
      'G\u00f6del, caf\u00e9, \u00e7a, \u0161, Erd\u0151s, na\u00efve',
    );
  });

  it('keeps LaTeX it cannot show as tokens', () => {
    const atoms = parseInline(SOURCES[7]!);
    expect(atoms.find((a) => a.kind === 'value')?.text).toBe('accuracy');
    expect(atoms.filter((a) => a.kind === 'token').map((a) => a.src)).toEqual([
      '$x_1 < \\frac{1}{2}$',
    ]);
  });
});

describe('editing', () => {
  it('escapes what is typed', () => {
    expect(typed('a', 1, ' 5% & {x}_1 \\ <')).toBe(
      'a 5\\% \\& \\{x\\}\\_1 \\textbackslash{} \\textless{}',
    );
  });

  it('types inside a group without rewriting it', () => {
    expect(typed(String.raw`x \textbf{ab  cd} y`, 3, 'Z')).toBe(String.raw`x \textbf{aZb  cd} y`);
    expect(typed(String.raw`x \textbf{ab} y`, 4, 'Z')).toBe(String.raw`x \textbf{abZ} y`);
  });

  it('does not run a command into a letter', () => {
    expect(typed(String.raw`\LaTeX`, 1, 'x')).toBe(String.raw`\LaTeX{}x`);
    expect(typed(String.raw`\LaTeX`, 1, ' x')).toBe(String.raw`\LaTeX{} x`);
  });

  it('formats a part of a text', () => {
    expect(formatted('one two three', 4, 7, 'bold' as never, 'textbf')).toBe(
      String.raw`one \textbf{two} three`,
    );
    expect(formatted(String.raw`one \textbf{two three}`, 8, 13, 'bold' as never)).toBe(
      String.raw`one \textbf{two }three`,
    );
    expect(formatted('one two', 0, 3, 'color' as never, 'HTML:ff8800')).toBe(
      String.raw`\textcolor[HTML]{ff8800}{one} two`,
    );
    expect(formatted('one two', 0, 7, 'size' as never, 'large')).toBe('{\\large one two}');
  });

  it('keeps other formatting of a group with several declarations', () => {
    expect(formatted(String.raw`{\bfseries\color{red} Red}`, 0, 3, 'bold' as never)).toBe(
      String.raw`\textcolor{red}{Red}`,
    );
  });

  it('keeps declarations when all text is replaced', () => {
    const line = readLine(String.raw`\centering\Large Hello`);
    const empty = { ...line, atoms: removeRange(line.atoms, 0, 5) };
    expect(writeLine(insert(empty, 0, 'New'))).toBe(String.raw`\centering\Large New`);
  });

  it('puts a value into the text', () => {
    const line = readLine('Accuracy: ');
    const at = indexAt(line.atoms, 9);
    const atoms: Atom[] = [...line.atoms.slice(0, at), charAtom(' '), valueAtom('acc')];
    expect(writeLine({ ...line, atoms })).toBe(String.raw`Accuracy: \acadusvalue{acc}`);
  });

  it('says what a selection has in common', () => {
    const { atoms } = readLine(String.raw`\textbf{a\emph{b}} c`);
    expect(commonFormat(atoms, 0, 2)).toEqual({ bold: 'textbf' });
    expect(commonFormat(atoms, 1, 2)).toEqual({ bold: 'textbf', italic: 'emph' });
    expect(commonFormat(atoms, 0, 4)).toEqual({});
  });
});
