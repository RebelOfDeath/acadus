import { describe, expect, it } from 'vitest';
import {
  LaTeXPdfViewStateService,
  LaTeXPdfViewStateServiceKey,
  parseEditOutput,
  parseViewBoxes,
  parseViewOutput,
  SyncTeXService,
  SyncTeXServiceKey,
} from '../../src/latex';
import { latexWorkspace } from './helpers';

// Output captured from synctex 1.5 (TeX Live 2026) on a compiled fixture.
const VIEW_OUTPUT = `This is SyncTeX command line utility, version 1.5
SyncTeX result begin
Output:main.pdf
Page:1
x:236.605042
y:134.764618
h:133.768356
v:134.764618
W:343.711060
H:6.918498
before:
offset:-1
middle:
after:
SyncTeX result end
`;

const EDIT_OUTPUT = `This is SyncTeX command line utility, version 1.5
SyncTeX result begin
Output:main.pdf
Input:/private/tmp/c3exp/./main.tex
Line:4
Column:-1
Offset:0
Context:
SyncTeX result end
`;

describe('parseViewOutput (MAN-62)', () => {
  it('reads page, x, y and H from real output', () => {
    expect(parseViewOutput(VIEW_OUTPUT)).toEqual({
      page: 1,
      x: 236.605042,
      y: 134.764618,
      height: 6.918498,
      width: 343.71106,
    });
  });

  it('returns the box width W when present and leaves it out when synctex printed none', () => {
    expect(parseViewOutput('Page:1\nx:1\ny:2\nW:30.5\nH:3\n')).toEqual({
      page: 1,
      x: 1,
      y: 2,
      height: 3,
      width: 30.5,
    });
    expect(parseViewOutput('Page:1\nx:1\ny:2\nH:3\n')).toEqual({ page: 1, x: 1, y: 2, height: 3 });
    // W after H still counts, and a width of the next record does not leak in.
    expect(parseViewOutput('Page:1\nx:1\ny:2\nH:3\nW:9\nPage:2\nx:5\ny:6\nH:7\nW:8\n')).toEqual({
      page: 1,
      x: 1,
      y: 2,
      height: 3,
      width: 9,
    });
  });

  it('needs all four fields', () => {
    expect(parseViewOutput('Page:1\nx:1\ny:2\n')).toBeUndefined();
    expect(parseViewOutput('x:1\ny:2\nH:3\n')).toBeUndefined();
    expect(parseViewOutput('Page:x\nx:1\ny:2\nH:3\n')).toBeUndefined();
    expect(parseViewOutput('')).toBeUndefined();
  });

  it('the first record with all fields wins, and the lowercase h is not the height', () => {
    const two = 'Page:1\nx:1\ny:2\nh:99\nH:3\nPage:2\nx:5\ny:6\nH:7\n';
    expect(parseViewOutput(two)).toEqual({ page: 1, x: 1, y: 2, height: 3 });
  });

  it('reads CRLF output and values with an exponent or a sign', () => {
    expect(parseViewOutput('Page:3\r\nx:-1.5e1\r\ny:+2\r\nH:.5\r\n')).toEqual({
      page: 3,
      x: -15,
      y: 2,
      height: 0.5,
    });
  });
});

describe('parseViewBoxes', () => {
  const record = (page: number, x: number, h: number, v: number, W: number, H: number): string =>
    `Page:${page}\nx:${x}\ny:${v - 2}\nh:${h}\nv:${v}\nW:${W}\nH:${H}\nbefore:\noffset:-1\nmiddle:\nafter:\n`;

  it('returns the box of every line a wrapped source line takes, at its left edge and not at the match', () => {
    // From a two-column article: one source line on three lines of the first column and one of the second.
    const output =
      record(1, 80.02, 72, 183.23, 228.64, 8.86) +
      record(1, 97.18, 72, 171.28, 228.64, 8.86) +
      record(1, 148.08, 72, 159.32, 228.64, 8.86) +
      record(1, 330.8, 310.61, 95.2, 228.64, 8.86);
    expect(parseViewBoxes(output)).toEqual([
      { page: 1, x: 72, y: 183.23, width: 228.64, height: 8.86 },
      { page: 1, x: 72, y: 171.28, width: 228.64, height: 8.86 },
      { page: 1, x: 72, y: 159.32, width: 228.64, height: 8.86 },
      { page: 1, x: 310.61, y: 95.2, width: 228.64, height: 8.86 },
    ]);
  });

  it('leaves out repeated boxes, the column around a line and a box inside a line', () => {
    const line = { page: 1, x: 310.61, y: 460.04, width: 228.64, height: 9.96 };
    const output =
      record(1, 413, 310.61, 460.04, 228.64, 9.96) +
      record(1, 413, 310.61, 672.75, 228.64, 547.95) +
      record(1, 526, 310.61, 460.04, 228.64, 9.96) +
      record(1, 400, 390, 459, 20, 6);
    expect(parseViewBoxes(output)).toEqual([line]);
  });

  it('marks a line at the matched point when synctex only names the column', () => {
    const output = record(1, 80, 72, 672, 228, 548).replace('y:670', 'y:300');
    expect(parseViewBoxes(output)).toEqual([{ page: 1, x: 72, y: 302, width: 228, height: 10 }]);
  });

  it('keeps a high box with no line in it, and a box of the same place on another page', () => {
    const output = record(1, 80, 72, 400, 228, 200) + record(2, 80, 72, 300, 228, 9);
    expect(parseViewBoxes(output)).toHaveLength(2);
  });

  it('skips records without a complete box or with an empty one, and reads CRLF', () => {
    expect(parseViewBoxes(VIEW_OUTPUT.replace('W:343.711060\n', ''))).toEqual([]);
    expect(parseViewBoxes(record(1, 1, 1, 9, 0, 5) + record(1, 1, 1, 9, 5, 0))).toEqual([]);
    expect(parseViewBoxes(record(3, 1, 1, 9, 5, 5).replace(/\n/g, '\r\n'))).toHaveLength(1);
    expect(parseViewBoxes('')).toEqual([]);
  });
});

describe('parseEditOutput (MAN-62)', () => {
  it('reads input, line and column from real output', () => {
    expect(parseEditOutput(EDIT_OUTPUT)).toEqual({
      filePath: '/private/tmp/c3exp/./main.tex',
      line: 4,
      column: -1,
    });
  });

  it('the column defaults to 0, and input and line are required', () => {
    expect(parseEditOutput('Input:a.tex\nLine:3\n')).toEqual({
      filePath: 'a.tex',
      line: 3,
      column: 0,
    });
    expect(parseEditOutput('Input:a.tex\n')).toBeUndefined();
    expect(parseEditOutput('Line:3\n')).toBeUndefined();
    expect(parseEditOutput('')).toBeUndefined();
  });

  it('keeps a path with spaces and a Windows-style path as printed', () => {
    expect(parseEditOutput('Input:/p/My Paper/ü chapter.tex\nLine:1\nColumn:2\n')!.filePath).toBe(
      '/p/My Paper/ü chapter.tex',
    );
    expect(parseEditOutput('Input:C:\\Users\\me\\paper\\main.tex\nLine:7\nColumn:0\n')).toEqual({
      filePath: 'C:\\Users\\me\\paper\\main.tex',
      line: 7,
      column: 0,
    });
  });
});

describe('SyncTeXService', () => {
  const files = { 'paper/main.tex': 'x', 'paper/main.pdf': 'pdf', 'paper/sections/a.tex': 'y' };

  function setup() {
    const ctx = latexWorkspace(files);
    const service = ctx.workspace.get(SyncTeXServiceKey);
    return { ctx, service, runner: ctx.platform.process };
  }

  it('isAvailable runs `synctex help` once per session and caches the answer', async () => {
    const { service, runner } = setup();
    runner.when(['synctex', 'help'], { exitCode: 0, stdout: 'usage' });
    expect(await service.isAvailable()).toBe(true);
    expect(await service.isAvailable()).toBe(true);
    expect(runner.calls).toHaveLength(1);
    expect(runner.calls[0]).toMatchObject({ argv: ['synctex', 'help'], timeoutMs: 5000 });
  });

  it('is unavailable for exit code 127 and for a program that cannot start, but not for another exit code', async () => {
    const a = setup();
    a.runner.when(['synctex', 'help'], { exitCode: 127 });
    expect(await a.service.isAvailable()).toBe(false);
    const b = setup();
    expect(await b.service.isAvailable()).toBe(false); // no rule: the fake reports ENOENT
    const c = setup();
    c.runner.when(['synctex', 'help'], { exitCode: 1 });
    expect(await c.service.isAvailable()).toBe(true);
  });

  it('forward looks up the line with a path relative to the PDF folder and caches by line and PDF time', async () => {
    const { service, runner } = setup();
    runner.when(['synctex', 'view', '-i', '4:0:sections/a.tex', '-o', 'main.pdf'], {
      stdout: VIEW_OUTPUT,
    });
    const location = await service.forward(
      '/project/paper/sections/a.tex',
      4,
      '/project/paper/main.pdf',
    );
    expect(location).toEqual({
      page: 1,
      x: 236.605042,
      y: 134.764618,
      height: 6.918498,
      width: 343.71106,
      boxes: [{ page: 1, x: 133.768356, y: 134.764618, width: 343.71106, height: 6.918498 }],
    });
    expect(runner.calls[0]).toMatchObject({ cwd: '/project/paper', timeoutMs: 10_000 });
    expect(
      await service.forward('/project/paper/sections/a.tex', 4, '/project/paper/main.pdf'),
    ).toEqual(location);
    expect(runner.calls).toHaveLength(1);
  });

  it('a new PDF modification time misses the cache', async () => {
    const { ctx, service, runner } = setup();
    runner.when(['synctex', 'view', '**'], { stdout: VIEW_OUTPUT });
    await service.forward('/project/paper/main.tex', 1, '/project/paper/main.pdf');
    ctx.platform.fs.touch('/project/paper/main.pdf', 5_000_000);
    await service.forward('/project/paper/main.tex', 1, '/project/paper/main.pdf');
    expect(runner.calls).toHaveLength(2);
  });

  it('forward retries once with the absolute path, and gives up when that fails too', async () => {
    const { service, runner } = setup();
    runner.when(['synctex', 'view', '-i', '4:0:/project/paper/sections/a.tex', '-o', 'main.pdf'], {
      stdout: VIEW_OUTPUT,
    });
    expect(
      await service.forward('/project/paper/sections/a.tex', 4, '/project/paper/main.pdf'),
    ).toBeDefined();
    expect(runner.calls.map((c) => c.argv[3])).toEqual([
      '4:0:sections/a.tex',
      '4:0:/project/paper/sections/a.tex',
    ]);
    const none = setup();
    expect(
      await none.service.forward('/project/paper/main.tex', 1, '/project/paper/main.pdf'),
    ).toBeUndefined();
    expect(none.runner.calls).toHaveLength(2);
  });

  it('forward needs exit code 0 and "Page:" in the output, and all four fields', async () => {
    const a = setup();
    a.runner.when(['synctex', 'view', '**'], { exitCode: 1, stdout: VIEW_OUTPUT });
    expect(
      await a.service.forward('/project/paper/main.tex', 1, '/project/paper/main.pdf'),
    ).toBeUndefined();
    const b = setup();
    b.runner.when(['synctex', 'view', '**'], { stdout: 'nothing found' });
    expect(
      await b.service.forward('/project/paper/main.tex', 1, '/project/paper/main.pdf'),
    ).toBeUndefined();
    const c = setup();
    c.runner.when(['synctex', 'view', '**'], { stdout: 'Page:1\nx:1\ny:2\n' });
    expect(
      await c.service.forward('/project/paper/main.tex', 1, '/project/paper/main.pdf'),
    ).toBeUndefined();
  });

  it('a tex file outside the PDF folder is passed as an absolute path', async () => {
    const { service, runner } = setup();
    runner.when(['synctex', 'view', '**'], { stdout: VIEW_OUTPUT });
    await service.forward('/project/shared/common.tex', 2, '/project/paper/main.pdf');
    expect(runner.calls[0]!.argv[3]).toBe('2:0:/project/shared/common.tex');
  });

  it('the cache holds at most 512 entries and drops the least recently used', async () => {
    const { service, runner } = setup();
    runner.when(['synctex', 'view', '**'], { stdout: VIEW_OUTPUT });
    for (let line = 1; line <= 513; line++)
      await service.forward('/project/paper/main.tex', line, '/project/paper/main.pdf');
    runner.calls.length = 0;
    await service.forward('/project/paper/main.tex', 513, '/project/paper/main.pdf');
    expect(runner.calls).toHaveLength(0);
    await service.forward('/project/paper/main.tex', 1, '/project/paper/main.pdf');
    expect(runner.calls).toHaveLength(1);
  });

  it('inverse runs `synctex edit` in the PDF folder and makes the path absolute', async () => {
    const { service, runner } = setup();
    runner.when(['synctex', 'edit', '-o', '1:100.5:200:main.pdf'], {
      stdout: 'Input:./sections/a.tex\nLine:3\nColumn:5\n',
    });
    expect(await service.inverse(1, 100.5, 200, '/project/paper/main.pdf')).toEqual({
      filePath: '/project/paper/sections/a.tex',
      line: 3,
      column: 5,
    });
    expect(runner.calls[0]).toMatchObject({ cwd: '/project/paper', timeoutMs: 10_000 });
  });

  it('inverse falls back to the project root for a relative path, and keeps an unresolvable one as printed', async () => {
    const { ctx, service, runner } = setup();
    await ctx.platform.fs.writeFile('/project/notes/n.tex', 'n');
    runner.when(['synctex', 'edit', '-o', '1:1:1:main.pdf'], {
      stdout: 'Input:notes/n.tex\nLine:1\n',
    });
    expect((await service.inverse(1, 1, 1, '/project/paper/main.pdf'))!.filePath).toBe(
      '/project/notes/n.tex',
    );
    runner.when(['synctex', 'edit', '-o', '2:1:1:main.pdf'], {
      stdout: 'Input:gone.tex\nLine:1\n',
    });
    expect((await service.inverse(2, 1, 1, '/project/paper/main.pdf'))!.filePath).toBe('gone.tex');
  });

  it('inverse returns nothing for a failed lookup', async () => {
    const { service, runner } = setup();
    runner.when(['synctex', 'edit', '**'], { exitCode: 1, stdout: 'Input:a\nLine:1\n' });
    expect(await service.inverse(1, 1, 1, '/project/paper/main.pdf')).toBeUndefined();
    const missing = setup();
    expect(await missing.service.inverse(1, 1, 1, '/project/paper/main.pdf')).toBeUndefined();
  });

  it('works with a PDF path that has spaces and unicode', async () => {
    const ctx = latexWorkspace({
      'Mein Paper/Bericht ü.pdf': 'pdf',
      'Mein Paper/Bericht ü.tex': 'x',
    });
    ctx.platform.process.when(
      ['synctex', 'view', '-i', '5:0:Bericht ü.tex', '-o', 'Bericht ü.pdf'],
      { stdout: VIEW_OUTPUT },
    );
    const location = await new SyncTeXService(ctx.workspace).forward(
      '/project/Mein Paper/Bericht ü.tex',
      5,
      '/project/Mein Paper/Bericht ü.pdf',
    );
    expect(location?.page).toBe(1);
  });
});

describe('LaTeXPdfViewStateService (MAN-59)', () => {
  it('remembers the last position per PDF path, in memory', () => {
    const state = new LaTeXPdfViewStateService();
    expect(state.lastKnown('/p/main.pdf')).toBeUndefined();
    state.record('/p/main.pdf', 7, 120.5);
    state.record('/p/other.pdf', 1, 0);
    expect(state.lastKnown('/p/main.pdf')).toEqual({ page: 7, yPt: 120.5 });
    state.record('/p/main.pdf', 9, 3);
    expect(state.lastKnown('/p/main.pdf')).toEqual({ page: 9, yPt: 3 });
    expect(state.lastKnown('/p/other.pdf')).toEqual({ page: 1, yPt: 0 });
  });

  it('is one instance per workspace through the registry', () => {
    const a = latexWorkspace();
    const b = latexWorkspace();
    const first = a.workspace.get(LaTeXPdfViewStateServiceKey);
    first.record('/x.pdf', 2, 2);
    expect(a.workspace.get(LaTeXPdfViewStateServiceKey)).toBe(first);
    expect(b.workspace.get(LaTeXPdfViewStateServiceKey).lastKnown('/x.pdf')).toBeUndefined();
  });
});
