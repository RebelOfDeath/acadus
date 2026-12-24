import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
/** The script of the skill `figure-options`, which starts the file that holds the options. */
const SCRIPT = path.join(REPO, 'claude/acadus/skills/figure-options/scripts/new-options.mjs');
/** The script that copies the chosen one into a file of its own. */
const TAKE = path.join(path.dirname(SCRIPT), 'take-option.mjs');
const OUT = '.acadus/figure-options/overview';

const PAPER = String.raw`% \begin{document} in a comment does not count
\documentclass{article}
\newcommand{\share}{95\%} % \begin{document}
\begin{document}
Text of the paper.
\end{document}
`;

describe('new-options.mjs', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'acadus-options-'));
    await mkdir(path.join(dir, 'paper'));
    await writeFile(path.join(dir, 'paper/main.tex'), PAPER);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const run = (...args: string[]) => start(SCRIPT, ...args);
  const start = (script: string, ...args: string[]) =>
    new Promise<{ code: number; answer: Record<string, unknown> }>((resolve) => {
      execFile(process.execPath, [script, ...args], { cwd: dir }, (error, stdout) => {
        resolve({ code: error ? 1 : 0, answer: JSON.parse(stdout) as Record<string, unknown> });
      });
    });
  const options = () => readFile(path.join(dir, OUT, 'options.tex'), 'utf8');

  it('puts one picture per option after the preamble of the paper', async () => {
    const { code, answer } = await run(
      ...['--paper', 'paper/main.tex', '--out', OUT, 'figure-stages', 'figure-loop', 'blank'],
    );
    expect(code).toBe(0);
    expect(answer['status']).toBe('success');
    const text = await options();
    expect(text).toContain(String.raw`\def\input@path{{../../../paper/}}`);
    expect(text).toContain(String.raw`\newcommand{\share}{95\%}`);
    expect(text).not.toContain('Text of the paper');
    expect(text.match(/\\begin\{tikzpicture\}/g)).toHaveLength(3);
    expect(text).toContain(String.raw`\textbf{B. Agent loop, one column}`);
    expect(text).toMatch(/\\usetikzlibrary\{[^}]*arrows\.meta[^}]*shapes\.geometric/);
    // Every style of the library, so that a component can be pasted in.
    expect(text).toMatch(/^ {2}heathigh\/\.style=/m);
  });

  it('never replaces a file of options', async () => {
    const args = ['--paper', 'paper/main.tex', '--out', OUT];
    await run(...args, 'figure-loop');
    const before = await options();
    const { code, answer } = await run(...args, 'figure-stages');
    expect(code).toBe(1);
    expect(answer['reason']).toMatch(/exists/);
    expect(await options()).toBe(before);
  });

  it.each([
    [['--paper', 'paper/main.tex', '--out', OUT, 'figure-nope'], /no starter figure-nope/],
    [['--paper', 'paper/main.tex', '--out', OUT, '../SKILL'], /no starter/],
    [['--paper', 'paper/absent.tex', '--out', OUT, 'blank'], /ENOENT/],
    [['--out', OUT, 'blank'], /Usage/],
    [['--paper', 'paper/main.tex', '--out', OUT, '--palette', 'neon', 'blank'], /no palette neon/],
  ])('says what is wrong with %j and writes nothing', async (args, reason) => {
    const { code, answer } = await run(...args);
    expect(code).toBe(1);
    expect(answer['reason']).toMatch(reason);
    await expect(options()).rejects.toThrow();
  });

  it('refuses a file that is not a root document', async () => {
    await writeFile(path.join(dir, 'paper/intro.tex'), 'Only text.');
    const { answer } = await run('--paper', 'paper/intro.tex', '--out', OUT, 'blank');
    expect(answer['reason']).toMatch(/root document/);
  });

  describe('take-option.mjs', () => {
    const FROM = ['--options', `${OUT}/options.tex`];
    beforeEach(() => run('--paper', 'paper/main.tex', '--out', OUT, 'figure-loop', 'figure-zoom'));

    it('copies one picture with only the styles it uses', async () => {
      const { answer } = await start(TAKE, ...FROM, '--option', 'b', '--to', 'figures/method.tikz');
      expect(answer).toMatchObject({
        status: 'success',
        libraries: ['arrows.meta', 'shapes.geometric'],
      });
      const text = await readFile(path.join(dir, 'figures/method.tikz'), 'utf8');
      expect(text).toMatch(/^\\definecolor[\s\S]*\n\\begin\{tikzpicture\}\[\n/);
      expect(text).toContain('\\definecolor{layerfill}{RGB}{212,231,255}');
      expect(text).not.toMatch(/definecolor\{lossfill|rgb,255/);
      expect(text).toContain('encoder/.style=');
      expect(text).toContain('(b) Encoder layer');
      expect(text).not.toMatch(/heathigh|agent\/\.style|Repository/);
    });

    it('keeps the options that the picture has', async () => {
      const file = path.join(dir, OUT, 'options.tex');
      const text = await readFile(file, 'utf8');
      await writeFile(
        file,
        text.replace(
          '\\begin{tikzpicture}',
          '\\begin{tikzpicture}[scale=0.9, every node/.append style={note}]',
        ),
      );
      await start(TAKE, ...FROM, '--option', 'A', '--to', 'a.tikz');
      const taken = await readFile(path.join(dir, 'a.tikz'), 'utf8');
      expect(taken).toMatch(/\},\nscale=0\.9, every node/);
      expect(taken).toContain('  note/.style=');
    });

    it('refuses to replace a file, and an option that is not there', async () => {
      const again = await start(TAKE, ...FROM, '--option', 'A', '--to', 'paper/main.tex');
      expect(again.answer['reason']).toMatch(/exists/);
      const absent = await start(TAKE, ...FROM, '--option', 'C', '--to', 'c.tikz');
      expect(absent.answer['reason']).toMatch(/no option C/);
    });
  });
});
