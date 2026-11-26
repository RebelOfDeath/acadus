import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SyncTeX, parseEditOutput, parseViewOutput, resolveTexPath, type Exec } from '../src/synctex';

const VIEW = `This is SyncTeX command line utility, version 1.5
SyncTeX result begin
Output:main.pdf
Page:1
x:55.440308
y:100.922729
h:55.440308
v:103.842049
W:486.000000
H:12.803777
before:
offset:-1
middle:
after:
Output:main.pdf
Page:2
x:112.117668
y:20.0
h:55.440308
v:103.842049
W:10
H:5
SyncTeX result end
`;

const EDIT = `This is SyncTeX command line utility, version 1.5
SyncTeX result begin
Output:main.pdf
Input:./chapters/ch03.tex
Line:12
Column:-1
Offset:0
Context:
SyncTeX result end
`;

describe('parseViewOutput', () => {
  it('takes the first record', () => {
    expect(parseViewOutput(VIEW)).toEqual({ page: 1, x: 55.440308, y: 100.922729, height: 12.803777, width: 486 });
  });
  it('works without a W line', () => {
    expect(parseViewOutput('Page:1\nx:1\ny:2\nH:3\n')).toEqual({ page: 1, x: 1, y: 2, height: 3 });
  });
  it('accepts CRLF output (Windows)', () => {
    expect(parseViewOutput(VIEW.replace(/\n/g, '\r\n'))?.page).toBe(1);
  });
  it('returns null without a complete record', () => {
    expect(parseViewOutput('SyncTeX result begin\nPage:3\nx:1\n')).toBeNull();
    expect(parseViewOutput('')).toBeNull();
    expect(parseViewOutput('Page:abc\nx:1\ny:2\nH:3\n')).toBeNull();
  });
});

describe('parseEditOutput', () => {
  it('reads input, line and a negative column', () => {
    expect(parseEditOutput(EDIT)).toEqual({ filePath: './chapters/ch03.tex', line: 12, column: -1 });
  });
  it('keeps paths with spaces and Windows drive letters', () => {
    expect(parseEditOutput('Input:C:\\My Paper\\main.tex\nLine:3\nColumn:0\n')?.filePath).toBe('C:\\My Paper\\main.tex');
  });
  it('returns null without a line', () => {
    expect(parseEditOutput('Input:a.tex\n')).toBeNull();
  });
  it('defaults a missing column to 0', () => {
    expect(parseEditOutput('Input:a.tex\nLine:4\n')).toEqual({ filePath: 'a.tex', line: 4, column: 0 });
  });
});

describe('resolveTexPath', () => {
  it('normalises ./ segments in an absolute path', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'sx-'));
    await writeFile(path.join(dir, 'main.tex'), 'x');
    expect(await resolveTexPath(`${dir}/./main.tex`, '/elsewhere')).toBe(path.join(dir, 'main.tex'));
  });
  it('resolves ./relative paths against the compile directory', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'sx-'));
    await mkdir(path.join(dir, 'chapters'));
    await writeFile(path.join(dir, 'chapters', 'ch03.tex'), 'x');
    expect(await resolveTexPath('./chapters/ch03.tex', dir)).toBe(path.join(dir, 'chapters', 'ch03.tex'));
    expect(await resolveTexPath('missing.tex', dir)).toBeNull();
  });
  it('keeps an absolute path that exists', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'sx space-'));
    const f = path.join(dir, 'a.tex');
    await writeFile(f, 'x');
    expect(await resolveTexPath(f, '/nonexistent')).toBe(f);
  });
});

describe('SyncTeX runner', () => {
  const fakeExec = (log: string[], out: (args: string[]) => string, code = 0): Exec =>
    async (cmd, args, opts) => {
      log.push(`${cmd} ${args.join(' ')} @${opts.cwd}`);
      return { code, stdout: out(args), stderr: '' };
    };

  it('runs view with the compile-dir-relative path and the pdf name, in the pdf directory', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'sx-'));
    const pdf = path.join(dir, 'main.pdf');
    await writeFile(pdf, 'x');
    const log: string[] = [];
    const sx = new SyncTeX(fakeExec(log, () => VIEW));
    const loc = await sx.forward(path.join(dir, 'chapters', 'ch03.tex'), 12, pdf);
    expect(loc?.page).toBe(1);
    expect(log).toEqual([`synctex view -i 12:0:chapters/ch03.tex -o main.pdf @${dir}`]);
  });

  it('falls back to the absolute tex path when the relative one finds nothing', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'sx-'));
    const pdf = path.join(dir, 'main.pdf');
    await writeFile(pdf, 'x');
    const tex = path.join(dir, 'a.tex');
    const log: string[] = [];
    const sx = new SyncTeX(fakeExec(log, (a) => (a.join(' ').includes(`:${tex} `) ? VIEW : '')));
    expect((await sx.forward(tex, 3, pdf))?.page).toBe(1);
    expect(log).toHaveLength(2);
  });

  it('caches by tex, line and pdf mtime', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'sx-'));
    const pdf = path.join(dir, 'main.pdf');
    await writeFile(pdf, 'x');
    const log: string[] = [];
    const sx = new SyncTeX(fakeExec(log, () => VIEW));
    await sx.forward(path.join(dir, 'a.tex'), 1, pdf);
    await sx.forward(path.join(dir, 'a.tex'), 1, pdf);
    expect(log).toHaveLength(1);
    const later = new Date(Date.now() + 5000);
    const { utimes } = await import('node:fs/promises');
    await utimes(pdf, later, later);
    await sx.forward(path.join(dir, 'a.tex'), 1, pdf);
    expect(log).toHaveLength(2);
  });

  it('evicts the oldest entry beyond the cache size', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'sx-'));
    const pdf = path.join(dir, 'main.pdf');
    await writeFile(pdf, 'x');
    const log: string[] = [];
    const sx = new SyncTeX(fakeExec(log, () => VIEW), 'synctex', 2);
    for (const l of [1, 2, 3]) await sx.forward(path.join(dir, 'a.tex'), l, pdf);
    await sx.forward(path.join(dir, 'a.tex'), 1, pdf);
    expect(log).toHaveLength(4);
  });

  it('returns null when the pdf is missing', async () => {
    const sx = new SyncTeX(fakeExec([], () => VIEW));
    expect(await sx.forward('/x/a.tex', 1, '/nonexistent/main.pdf')).toBeNull();
  });

  it('inverse passes page:x:y:file and resolves the input', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'sx space-'));
    await mkdir(path.join(dir, 'chapters'));
    await writeFile(path.join(dir, 'chapters', 'ch03.tex'), 'x');
    const log: string[] = [];
    const sx = new SyncTeX(fakeExec(log, () => EDIT));
    const loc = await sx.inverse(4, 100.5, 200.25, path.join(dir, 'main.pdf'));
    expect(loc).toEqual({ filePath: path.join(dir, 'chapters', 'ch03.tex'), line: 12, column: -1 });
    expect(log[0]).toBe(`synctex edit -o 4:100.5:200.25:main.pdf @${dir}`);
  });

  it('inverse returns null on a non-zero exit', async () => {
    const sx = new SyncTeX(fakeExec([], () => EDIT, 1));
    expect(await sx.inverse(1, 1, 1, '/x/main.pdf')).toBeNull();
  });

  it('reports availability from the exit code and a missing binary', async () => {
    expect(await new SyncTeX(fakeExec([], () => '', 0)).isAvailable()).toBe(true);
    expect(await new SyncTeX(fakeExec([], () => '', 127)).isAvailable()).toBe(false);
    const enoent: Exec = async () => ({ code: null, stdout: '', stderr: '', error: 'spawn synctex ENOENT' });
    expect(await new SyncTeX(enoent).isAvailable()).toBe(false);
  });
});
