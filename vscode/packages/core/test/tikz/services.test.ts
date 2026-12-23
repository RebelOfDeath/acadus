import { describe, expect, it } from 'vitest';
import {
  MAX_IMAGE_BYTES,
  registerLatexServices,
  registerTikzServices,
  TikzContextServiceKey,
  TikzGraphicsServiceKey,
  TikzPreviewServiceKey,
} from '../../src';
import { createTestWorkspace } from '../../src/testing';
import type { ProcessSpec } from '../../src/contracts';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGP8z4AATAxEcQAz0QEHOoQ+uAAAAABJRU5ErkJggg==',
  'base64',
);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"/>');
const MAIN = [
  '\\documentclass{article}',
  '\\usepackage{tikz,house}',
  '% \\input{ignored}',
  '\\input{macros}',
  '\\input{prose}',
  '\\begin{document}',
  '\\input{figures/a.tikz}',
  '\\end{document}',
].join('\n');
const PICTURE = '\\begin{tikzpicture}\\node{x};\\end{tikzpicture}\n';

function setup(files: Record<string, string | Uint8Array> = {}) {
  const made = createTestWorkspace({
    files: {
      '/project/main.tex': MAIN,
      '/project/house.sty': '\\ProvidesPackage{house}\n\\newcommand{\\house}{h}\n',
      '/project/macros.tex': '\\def\\m{m}\n',
      '/project/prose.tex': 'Only words.\n',
      '/project/ignored.tex': '\\def\\no{}\n',
      '/project/figures/a.tikz': PICTURE,
      ...files,
    },
    registrations: [registerLatexServices, registerTikzServices],
  });
  const { workspace } = made;
  return {
    ...made,
    context: workspace.get(TikzContextServiceKey),
    graphics: workspace.get(TikzGraphicsServiceKey),
    preview: workspace.get(TikzPreviewServiceKey),
  };
}

const FILE = '/project/figures/a.tikz';

describe('context of a picture', () => {
  it('is the preamble of the root document with its definitions written out', async () => {
    const { context } = setup();
    const found = await context.contextFor(FILE);
    expect(found.rootFile).toBe('/project/main.tex');
    expect(found.rootDir).toBe('/project');
    expect(found.context).toContain('\\def\\m{m}');
    expect(found.context).toContain('\\newcommand{\\house}{h}');
    expect(found.context).not.toContain('\\ProvidesPackage');
    expect(found.context).toContain('\\input{prose}');
    expect(found.context).not.toContain('\\def\\no');
    expect(found.context).not.toContain('\\begin{document}');
  });

  it('writes a file out where TeX reads it, not where a comment names it', async () => {
    const { context } = setup({
      '/project/main.tex':
        '\\documentclass{article}\n% \\input{macros}\n\\input{macros}\n\\begin{document}\n\\input{figures/a.tikz}\n\\end{document}\n',
      '/project/macros.tex': '\\def\\one{1}\n\\def\\two{2}\n',
    });
    const found = await context.contextFor(FILE);
    expect(found.context).toContain('% \\input{macros}\n\\def\\one{1}\n\\def\\two{2}');
  });

  it('reads unsaved text of the root, and is empty for a document with its own preamble', async () => {
    const { context, platform } = setup();
    await platform.documents.replaceText('/project/macros.tex', '\\def\\unsaved{}\n');
    expect((await context.contextFor(FILE)).context).toContain('\\def\\unsaved');
    const own = await context.contextFor('/project/main.tex');
    expect(own.context).toBe('');
    expect(own.ownPreamble).toBe(true);
    expect(own.preamble).toContain('\\usepackage{tikz,house}');
  });

  it('picks the root that inputs the file when there are several', async () => {
    const { context } = setup({
      '/project/aaa.tex':
        '\\documentclass{article}\n\\def\\other{}\n\\begin{document}\\end{document}',
    });
    expect((await context.contextFor(FILE)).rootFile).toBe('/project/main.tex');
  });
});

describe('images', () => {
  it('stores in the figures folder, reuses an identical file and never overwrites', async () => {
    const { graphics, platform } = setup();
    const add = (data: Uint8Array) => graphics.importImage(FILE, { name: 'net plot.jpeg', data });
    expect(await add(PNG)).toMatchObject({
      ok: true,
      image: { path: 'figures/net-plot.png', asset: { status: 'resolved', mimeType: 'image/png' } },
    });
    expect(await add(PNG)).toMatchObject({ ok: true, image: { path: 'figures/net-plot.png' } });
    const other = Buffer.concat([PNG, Buffer.from([0])]);
    expect(await add(other)).toMatchObject({ ok: true, image: { path: 'figures/net-plot-2.png' } });
    expect(await platform.fs.readFile('/project/figures/net-plot.png')).toEqual(
      new Uint8Array(PNG),
    );
  });

  it('uses \\graphicspath for the folder and the name', async () => {
    const { graphics } = setup({
      '/project/main.tex': MAIN.replace('\\input{macros}', '\\graphicspath{{img/}}'),
    });
    expect(await graphics.importImage(FILE, { name: 'a.png', data: PNG })).toMatchObject({
      ok: true,
      image: { path: 'a.png', file: '/project/img/a.png' },
    });
    expect(await graphics.load(FILE, ['a', 'nope'])).toMatchObject({
      a: { status: 'resolved' },
      nope: { status: 'missing' },
    });
  });

  it('refuses other types, large files and SVG with outside references', async () => {
    const { graphics } = setup();
    const add = (name: string, data: Uint8Array) => graphics.importImage(FILE, { name, data });
    expect(await add('a.png', Buffer.from('not an image'))).toMatchObject({
      ok: false,
      needsRaster: false,
    });
    expect(await add('big.png', Buffer.alloc(MAX_IMAGE_BYTES + 1))).toMatchObject({
      ok: false,
      reason: 'The image is 20 MB. Images up to 20 MB can be used.',
    });
    expect(
      await add('a.svg', Buffer.from('<svg><image href="http://x/y.png"/></svg>')),
    ).toMatchObject({
      ok: false,
      needsRaster: false,
    });
  });

  it('converts SVG with the first program present, else asks for a raster image', async () => {
    const { graphics, platform } = setup();
    expect(await graphics.importImage(FILE, { name: 'v.svg', data: SVG })).toEqual({
      ok: false,
      needsRaster: true,
    });
    expect(await platform.fs.stat('/project/figures/v.svg')).toBeUndefined();
    platform.process.when(['inkscape', '**'], async (spec: ProcessSpec) => {
      const out = spec.argv
        .find((a) => a.startsWith('--export-filename='))
        ?.split('=')[1] as string;
      await platform.fs.writeFile(out, '%PDF-1.5 /MediaBox [0 0 30 15]');
      return {};
    });
    const added = await graphics.importImage(FILE, { name: 'v.svg', data: SVG });
    expect(added).toMatchObject({
      ok: true,
      image: { path: 'figures/v.pdf', asset: { status: 'resolved', mimeType: 'image/svg+xml' } },
    });
    // The SVG next to the PDF draws it, so no converter runs for the canvas.
    expect(platform.process.calls.slice(-2).map((c) => c.argv[0])).toEqual([
      'rsvg-convert',
      'inkscape',
    ]);
    expect(await platform.fs.stat('/project/figures/v.svg')).toBeDefined();
  });

  it('says why a PDF cannot be drawn, and refuses paths out of the project', async () => {
    const { graphics } = setup({
      '/project/p.pdf': '%PDF-1.5 /MediaBox [0 0 30 15]',
      '/elsewhere/x.png': PNG,
    });
    expect(
      await graphics.load(FILE, ['p', '../elsewhere/x.png', '/elsewhere/x.png']),
    ).toMatchObject({
      p: { status: 'unsupported' },
      '../elsewhere/x.png': { status: 'unsupported', reason: 'The file is outside the project.' },
      '/elsewhere/x.png': { status: 'unsupported', reason: 'The file is outside the project.' },
    });
  });
});

describe('preview', () => {
  const request = { file: FILE, source: PICTURE, figureIndex: 0 };

  it('says that TeX is missing', async () => {
    const { preview } = setup();
    expect(await preview.preview(request)).toMatchObject({ ok: false, kind: 'no-tex' });
  });

  it('runs latex without shell escape, dumps the preamble once, and reports lines', async () => {
    const { preview, platform } = setup();
    platform.process.when(['latex', '--version'], { stdout: 'pdfTeX 1\n' });
    platform.process.when(['latex', '-ini', '**'], async (spec: ProcessSpec) => {
      const job = spec.argv[2]?.split('=')[1] as string;
      const dir = spec.argv[3]?.split('=')[1] as string;
      await platform.fs.writeFile(`${dir}/${job}.fmt`, 'fmt');
      return {};
    });
    platform.process.when(['latex', '**'], {
      exitCode: 1,
      stdout: './acadus-tikz-picture.tex:1: Missing $ inserted.\n',
    });
    for (let i = 0; i < 2; i++) {
      expect(await preview.preview(request)).toMatchObject({
        ok: false,
        kind: 'failed',
        problems: [{ message: 'Missing $ inserted.', line: 1 }],
      });
    }
    const calls = platform.process.callsTo('latex');
    expect(calls.filter((c) => c.argv.includes('-ini'))).toHaveLength(1);
    const compiles = calls.filter((c) => c.argv.some((a) => a.startsWith('-fmt=')));
    expect(compiles).toHaveLength(2);
    for (const call of compiles) {
      expect(call.argv).toContain('-no-shell-escape');
      expect(call.cwd).toBe('/project');
      expect(call.timeoutMs).toBeGreaterThan(0);
    }
  });

  it('uses lualatex for a preamble that needs it, without a format', async () => {
    const { preview, platform } = setup({
      '/project/main.tex': MAIN.replace('\\input{macros}', '\\usepackage{fontspec}'),
    });
    platform.process.when(['lualatex', '**'], { exitCode: 1, stdout: '! boom\n' });
    expect(await preview.preview(request)).toMatchObject({ problems: [{ message: 'boom' }] });
    expect(platform.process.calls.map((c) => c.argv[0])).toEqual(['lualatex']);
  });

  it('writes a standalone file with the styles, macros and current values', async () => {
    const source =
      '\\tikzset{s/.style={draw}}\n\\begin{tikzpicture}\\node[s]{\\acadusvalue{acc}};\\end{tikzpicture}\n';
    const { preview } = setup({
      '/project/acadus-values.tex': '\\expandafter\\def\\csname acadus@acc\\endcsname{92\\%}\n',
    });
    const result = await preview.export({ file: FILE, source, figureIndex: 0 }, 'tex');
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(Buffer.from(result.data).toString('utf8')).toBe(
      [
        '\\documentclass[border=2pt]{standalone}',
        '\\usepackage{tikz}',
        '\\makeatletter',
        '\\def\\m{m}',
        '\\newcommand{\\house}{h}',
        '\\tikzset{s/.style={draw}}',
        '\\makeatother',
        '\\begin{document}',
        '\\begin{tikzpicture}\\node[s]{{92\\%}};\\end{tikzpicture}',
        '\\end{document}',
        '',
      ].join('\n'),
    );
  });
});

describe('generated values and trust', () => {
  const picture = (id: string): string =>
    `\\begin{tikzpicture}\\node{\\acadusvalue{${id}}};\\end{tikzpicture}\n`;

  it('puts the current values of a picture into its context', async () => {
    const { context } = setup({
      '/project/acadus-values.tex':
        '\\expandafter\\def\\csname acadus@acc\\endcsname{0.91}\n\\expandafter\\def\\csname acadus@other\\endcsname{7}\n',
    });
    const found = await context.contextFor(FILE, picture('acc'));
    expect(found.context).toContain('\\ifthenelse{\\equal{#1}{acc}}{0.91}');
    expect(found.context).not.toContain('{other}');
    const own = await context.contextFor(
      '/project/own.tex',
      `\\documentclass{article}\\begin{document}\n${picture('acc')}\\end{document}\n`,
    );
    expect(own.context).toContain('{0.91}');
    expect(own.context).not.toContain('documentclass');
  });

  it('says that the workspace is not trusted when programs may not start', async () => {
    const { preview, platform } = setup();
    const message = 'This workspace is not trusted.';
    platform.process.when(['**'], { startError: { code: 'EPERM', message } });
    const request = { file: FILE, source: PICTURE, figureIndex: 0 };
    expect(await preview.preview(request)).toMatchObject({
      ok: false,
      kind: 'failed',
      problems: [{ message }],
    });
    expect(await preview.export(request, 'pdf')).toMatchObject({ ok: false, kind: 'failed' });
  });
});
