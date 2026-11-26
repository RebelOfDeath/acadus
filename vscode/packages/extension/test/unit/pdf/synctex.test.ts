import { describe, expect, it } from 'vitest';
import { FakeProcessRunner, InMemoryFileSystem } from '@acadus/core/testing';
import {
  FORWARD_CACHE_SIZE,
  SyncTex,
  parseEditOutput,
  parseViewOutput,
} from '../../../src/pdf/synctex';

// Captured from synctex 1.5 on the compiled iris-classification paper (acadus-plugin/examples).
const VIEW = `This is SyncTeX command line utility, version 1.5
SyncTeX result begin
Output:main.pdf
Page:1
x:322.623291
y:500.079956
h:307.131439
v:502.236786
W:234.308838
H:8.951235
before:
offset:-1
middle:
after:
SyncTeX result end
`;

const EDIT = `This is SyncTeX command line utility, version 1.5
SyncTeX result begin
Output:main.pdf
Input:/private/tmp/e3iris.UUsc/paper/./main.tex
Line:48
Column:-1
Offset:0
Context:
SyncTeX result end
`;

describe('parseViewOutput', () => {
  it('reads page, x, y, H and W from real synctex output', () => {
    expect(parseViewOutput(VIEW)).toEqual({
      page: 1,
      x: 322.623291,
      y: 500.079956,
      height: 8.951235,
      width: 234.308838,
    });
  });

  it('takes the first complete record', () => {
    const two = `Page:2\nx:1\ny:2\nH:3\nPage:9\nx:9\ny:9\nH:9\n`;
    expect(parseViewOutput(two)).toEqual({ page: 2, x: 1, y: 2, height: 3 });
  });

  it('needs all four of Page, x, y and H', () => {
    expect(parseViewOutput('Page:1\nx:2\ny:3\n')).toBeUndefined();
    expect(parseViewOutput('x:2\ny:3\nH:1\n')).toBeUndefined();
    expect(parseViewOutput('')).toBeUndefined();
  });

  it('reads CRLF output and ignores malformed numbers', () => {
    expect(parseViewOutput('Page:3\r\nx:1.5\r\ny:2.5\r\nH:4\r\n')).toEqual({
      page: 3,
      x: 1.5,
      y: 2.5,
      height: 4,
    });
    expect(parseViewOutput('Page:x\nx:1\ny:2\nH:3\n')).toBeUndefined();
    expect(parseViewOutput('Page:1\nx:1\ny:2\nH:abc\n')).toBeUndefined();
  });

  it('accepts exponent notation', () => {
    expect(parseViewOutput('Page:1\nx:1e2\ny:-3\nH:.5\n')).toEqual({
      page: 1,
      x: 100,
      y: -3,
      height: 0.5,
    });
  });
});

describe('parseEditOutput', () => {
  it('reads input, line and column from real synctex output', () => {
    expect(parseEditOutput(EDIT)).toEqual({
      filePath: '/private/tmp/e3iris.UUsc/paper/./main.tex',
      line: 48,
      column: -1,
    });
  });

  it('defaults the column to 0 and requires input and line', () => {
    expect(parseEditOutput('Input:a.tex\nLine:3\n')).toEqual({
      filePath: 'a.tex',
      line: 3,
      column: 0,
    });
    expect(parseEditOutput('Input:a.tex\n')).toBeUndefined();
    expect(parseEditOutput('Line:3\n')).toBeUndefined();
  });

  it('keeps paths with spaces and Windows-style paths', () => {
    expect(
      parseEditOutput('Input:/home/ana lee/my paper/main.tex\nLine:1\nColumn:0\n')?.filePath,
    ).toBe('/home/ana lee/my paper/main.tex');
    expect(parseEditOutput('Input:C:\\Users\\Ana\\paper\\main.tex\nLine:7\nColumn:2\n')).toEqual({
      filePath: 'C:\\Users\\Ana\\paper\\main.tex',
      line: 7,
      column: 2,
    });
  });
});

describe('SyncTex', () => {
  const pdf = '/proj/paper/main.pdf';
  const tex = '/proj/paper/chapters/intro.tex';
  const tool = (name: string): Promise<string> => Promise.resolve(name);

  function setup(runner: FakeProcessRunner, files: Record<string, string> = {}) {
    const fs = new InMemoryFileSystem({
      [pdf]: '%PDF',
      [tex]: 'x',
      '/proj/paper/main.tex': 'x',
      ...files,
    });
    return { fs, sync: new SyncTex({ runner, fs, tool, root: '/proj' }) };
  }

  it('is available unless synctex is missing or exits 127', async () => {
    const ok = new FakeProcessRunner().when(['synctex', 'help'], { exitCode: 1 });
    expect(await setup(ok).sync.isAvailable()).toBe(true);
    const missing = new FakeProcessRunner();
    expect(await setup(missing).sync.isAvailable()).toBe(false);
    const code127 = new FakeProcessRunner().when(['synctex', 'help'], { exitCode: 127 });
    expect(await setup(code127).sync.isAvailable()).toBe(false);
  });

  it('probes once per session', async () => {
    const r = new FakeProcessRunner().when(['synctex', 'help'], { exitCode: 0 });
    const { sync } = setup(r);
    await sync.isAvailable();
    await sync.isAvailable();
    await Promise.all([sync.isAvailable(), sync.isAvailable()]);
    expect(r.callsTo('synctex')).toHaveLength(1);
  });

  it('runs view in the PDF folder with the tex path relative to it', async () => {
    const r = new FakeProcessRunner().when(
      ['synctex', 'view', '-i', '10:0:chapters/intro.tex', '-o', 'main.pdf'],
      { stdout: VIEW },
    );
    const { sync } = setup(r);
    expect(await sync.forward(tex, 10, pdf)).toMatchObject({ page: 1, y: 500.079956 });
    expect(r.calls[0]?.cwd).toBe('/proj/paper');
    expect(r.calls[0]?.timeoutMs).toBe(10_000);
  });

  it('retries once with the absolute path when the relative form fails', async () => {
    const r = new FakeProcessRunner()
      .when(['synctex', 'view', '-i', '10:0:chapters/intro.tex', '-o', 'main.pdf'], { exitCode: 1 })
      .when(['synctex', 'view', '-i', `10:0:${tex}`, '-o', 'main.pdf'], { stdout: VIEW });
    const { sync } = setup(r);
    expect(await sync.forward(tex, 10, pdf)).toBeDefined();
    expect(r.callsTo('synctex')).toHaveLength(2);
  });

  it('answers nothing when both runs fail, and when the output has no Page line', async () => {
    const r = new FakeProcessRunner().when(['synctex', 'view', '**'], {
      stdout: 'SyncTeX result begin\nSyncTeX result end\n',
    });
    expect(await setup(r).sync.forward(tex, 10, pdf)).toBeUndefined();
    const failing = new FakeProcessRunner().when(['synctex', 'view', '**'], {
      exitCode: 1,
      stdout: VIEW,
    });
    expect(await setup(failing).sync.forward(tex, 10, pdf)).toBeUndefined();
  });

  it('answers nothing when the PDF is missing', async () => {
    const r = new FakeProcessRunner().when(['synctex', 'view', '**'], { stdout: VIEW });
    const { sync } = setup(r);
    expect(await sync.forward(tex, 10, '/proj/paper/none.pdf')).toBeUndefined();
    expect(r.callsTo('synctex')).toHaveLength(0);
  });

  it('caches by file, line, column and PDF modification time (XC-41)', async () => {
    const r = new FakeProcessRunner().when(['synctex', 'view', '**'], { stdout: VIEW });
    const { sync, fs } = setup(r);
    await sync.forward(tex, 10, pdf);
    await sync.forward(tex, 10, pdf);
    expect(sync.viewRuns).toBe(1);
    await sync.forward(tex, 11, pdf);
    expect(sync.viewRuns).toBe(2);
    fs.touch(pdf, Date.now() + 5000);
    await sync.forward(tex, 10, pdf);
    expect(sync.viewRuns).toBe(3);
  });

  it('keeps at most 512 results, dropping the least recently used', async () => {
    const r = new FakeProcessRunner().when(['synctex', 'view', '**'], { stdout: VIEW });
    const { sync } = setup(r);
    for (let line = 1; line <= FORWARD_CACHE_SIZE + 1; line++) await sync.forward(tex, line, pdf);
    const runs = sync.viewRuns;
    await sync.forward(tex, 1, pdf);
    expect(sync.viewRuns).toBe(runs + 1);
    await sync.forward(tex, FORWARD_CACHE_SIZE + 1, pdf);
    expect(sync.viewRuns).toBe(runs + 1);
  });

  it('runs edit with page, x, y and the PDF name, and resolves a relative Input against the PDF folder', async () => {
    const r = new FakeProcessRunner().when(['synctex', 'edit', '-o', '1:200:150:main.pdf'], {
      stdout: 'Input:./chapters/intro.tex\nLine:48\nColumn:-1\n',
    });
    const { sync } = setup(r);
    expect(await sync.inverse(1, 200, 150, pdf)).toEqual({ filePath: tex, line: 48, column: -1 });
    expect(r.calls[0]?.cwd).toBe('/proj/paper');
  });

  it('resolves a relative Input against the project root when the PDF folder has no such file', async () => {
    const r = new FakeProcessRunner().when(['synctex', 'edit', '**'], {
      stdout: 'Input:shared/notes.tex\nLine:2\nColumn:0\n',
    });
    const { sync } = setup(r, { '/proj/shared/notes.tex': 'x' });
    expect((await sync.inverse(1, 1, 1, pdf))?.filePath).toBe('/proj/shared/notes.tex');
  });

  it('keeps an Input path it cannot resolve, and answers nothing on failure', async () => {
    const r = new FakeProcessRunner().when(['synctex', 'edit', '**'], {
      stdout: 'Input:/gone/a.tex\nLine:2\nColumn:0\n',
    });
    expect((await setup(r).sync.inverse(1, 1, 1, pdf))?.filePath).toBe('/gone/a.tex');
    const failing = new FakeProcessRunner().when(['synctex', 'edit', '**'], { exitCode: 1 });
    expect(await setup(failing).sync.inverse(1, 1, 1, pdf)).toBeUndefined();
    expect(await setup(new FakeProcessRunner()).sync.inverse(1, 1, 1, pdf)).toBeUndefined();
  });

  it('formats fractional points without locale separators', async () => {
    const r = new FakeProcessRunner().when(['synctex', 'edit', '**'], { exitCode: 1 });
    await setup(r).sync.inverse(2, 12.5, 400.25, pdf);
    expect(r.calls[0]?.argv).toEqual(['synctex', 'edit', '-o', '2:12.5:400.25:main.pdf']);
  });
});
