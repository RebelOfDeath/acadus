import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
/** The script of the skill `figure-options`, which starts the file that holds the options. */
const SCRIPT = path.join(REPO, 'claude/acadus/skills/figure-options/scripts/new-options.mjs');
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

  const run = (...args: string[]) =>
    new Promise<{ code: number; answer: Record<string, unknown> }>((resolve) => {
      execFile(process.execPath, [SCRIPT, ...args], { cwd: dir }, (error, stdout) => {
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
});
