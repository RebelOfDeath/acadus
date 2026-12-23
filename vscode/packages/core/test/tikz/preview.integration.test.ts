import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CancellationTokenSource,
  createWorkspace,
  DirectoryResources,
  FileDocuments,
  findTikzPictures,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  registerLatexServices,
  registerTikzServices,
  SystemClock,
  TikzContextServiceKey,
  TikzGraphicsServiceKey,
  TikzPreviewServiceKey,
  type PlatformServices,
} from '../../src';
import type * as Engine_ from '@acadus/tikz-engine';
import { createTestWorkspace } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

const resources = fileURLToPath(new URL('../../resources', import.meta.url));

function has(program: string): boolean {
  try {
    execFileSync(program, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const tex = has('latex') && has('pdflatex') && has('dvisvgm') && has('kpsewhich');
const poppler = (() => {
  try {
    execFileSync('pdftocairo', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

// A 4 by 2 pixel red PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGP8z4AATAxEcQAz0QEHOoQ+uAAAAABJRU5ErkJggg==',
  'base64',
);
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="blue"/></svg>';

const temp = useTempProjects();

async function setup(files: Record<string, string | Uint8Array>) {
  const project = await temp.create(undefined, { files });
  const cache = await temp.create();
  const fs = new NodeFileSystem();
  const base = createTestWorkspace();
  const env = new NodeEnvironment({
    homeDir: cache.dir,
    env: { ...process.env, XDG_CACHE_HOME: cache.dir },
  });
  const platform: PlatformServices = {
    ...base.platform,
    fs,
    documents: new FileDocuments(fs),
    process: new NodeProcessRunner(env),
    env,
    clock: new SystemClock(),
    resources: new DirectoryResources(resources),
  };
  const workspace = createWorkspace({
    root: project.dir,
    platform,
    registrations: [registerLatexServices, registerTikzServices],
  });
  return { project, cache, workspace, preview: workspace.get(TikzPreviewServiceKey) };
}

const MAIN = `\\documentclass{article}
\\usepackage{amsmath}
\\usepackage{graphicx}
\\usepackage{tikz}
\\input{macros}
\\usepackage{house}
\\graphicspath{{img/}}
\\begin{document}
\\input{figures/model.tikz}
\\end{document}
`;
const MACROS = '\\newcommand{\\enc}{Encoder $f_\\theta$}\n\\usetikzlibrary{arrows.meta}\n';
const HOUSE =
  '\\ProvidesPackage{house}\n\\definecolor{house}{HTML}{3366AA}\n\\tikzset{block/.style={draw=house,rounded corners}}\n';
const PICTURE = `\\tikzset{mine/.style={thick}}
\\begin{tikzpicture}
  \\node[block,mine] (a) {\\enc};
  \\draw[-{Stealth}] (a) -- (3,0) node[right] {\\acadusvalue{acc}};
\\end{tikzpicture}
`;
const PROJECT = {
  'main.tex': MAIN,
  'macros.tex': MACROS,
  'house.sty': HOUSE,
  'figures/model.tikz': PICTURE,
  'acadus-values.tex': '\\expandafter\\def\\csname acadus@acc\\endcsname{91.2\\%}\n',
  'img/photo.png': PNG,
};

const engine = fileURLToPath(new URL('../../../tikz-engine/dist/engine.mjs', import.meta.url));

// The CodeLens and the preview count pictures without the engine, so the two counts must agree.
describe.skipIf(!existsSync(engine))('pictures as the built engine counts them', () => {
  it('are the same', async () => {
    const { parseFigures } = (await import(engine)) as typeof Engine_;
    const source = [
      '% \\begin{tikzpicture}\\end{tikzpicture}',
      '\\begin{verbatim}\\begin{tikzpicture}\\end{tikzpicture}\\end{verbatim}',
      '\\begin{lstlisting}\n\\begin{tikzpicture}\\end{tikzpicture}\n\\end{lstlisting}',
      '\\begin{minted}{latex}\n\\begin{tikzpicture}\\end{tikzpicture}\n\\end{minted}',
      '\\begin{comment}\n\\begin{tikzpicture}\\end{tikzpicture}\n\\end{comment}',
      '\\newcommand{\\t}[1]{\\begin{tikzpicture}\\node{#1};\\end{tikzpicture}}',
      '\\begin{tikzpicture}\\node{\\tikz{\\draw(0,0)--(1,0);}};\\end{tikzpicture}',
      '\\begin{figure}\\begin{tikzpicture}\n\\end{tikzpicture}\\end{figure}',
    ].join('\n');
    const mine = findTikzPictures(source).map((p) => [p.from, p.to, p.startLine, p.endLine]);
    const theirs = parseFigures(source).map((f) => [
      f.range.from,
      f.range.to,
      f.startLine,
      f.endLine,
    ]);
    expect(mine).toEqual(theirs);
  });
});

describe.skipIf(!tex)('TikZ preview with real TeX', () => {
  it('compiles a .tikz file with the preamble of the paper, and keeps the source tree clean', async () => {
    const { project, cache, workspace, preview } = await setup(PROJECT);
    const file = project.resolve('figures/model.tikz');
    const before = (await readdir(project.dir, { recursive: true })).sort();

    const context = await workspace.get(TikzContextServiceKey).contextFor(file);
    expect(context.rootFile).toBe(project.resolve('main.tex'));
    expect(context.context).toContain('\\definecolor{house}');
    expect(context.context).toContain('\\newcommand{\\enc}');

    const request = { file, source: PICTURE, figureIndex: 0 };
    const first = await preview.preview(request);
    expect(first).toMatchObject({ ok: true });
    const second = await preview.preview(request);
    expect(second).toMatchObject({ ok: true });
    if (first.ok && second.ok) {
      expect(second.svg).toContain('<svg');
      console.log('dvi route ms', first.durationMs, second.durationMs);
    }
    const formats = await readdir(cache.dir, { recursive: true });
    expect(formats.filter((f) => f.endsWith('.fmt'))).toHaveLength(1);
    // Every recorded file is still there, so the next preview uses the format again.
    const inputs = formats.find((f) => f.endsWith('.inputs.json')) as string;
    const recorded = JSON.parse(await readFile(path.join(cache.dir, inputs), 'utf8')) as string[][];
    expect(recorded.length).toBeGreaterThan(10);
    console.log('recorded', recorded.length);
    expect(recorded.filter(([file]) => !existsSync(file as string))).toEqual([]);
    expect((await readdir(project.dir, { recursive: true })).sort()).toEqual(before);
  });

  it.skipIf(!poppler)('includes images, found through \\graphicspath', async () => {
    const { project, preview } = await setup(PROJECT);
    const source = `\\begin{tikzpicture}
\\node {\\includegraphics[width=2cm]{photo}};
\\end{tikzpicture}
`;
    const result = await preview.preview({
      file: project.resolve('figures/model.tikz'),
      source,
      figureIndex: 0,
    });
    expect(result).toMatchObject({ ok: true });
    if (result.ok) {
      expect(result.svg).toContain('<image');
      const width = Number(/width="([\d.]+)/.exec(result.svg)?.[1]);
      // 2 cm plus the margins, not a whole page.
      expect(width).toBeGreaterThan(55);
      expect(width).toBeLessThan(75);
      console.log('pdf route ms', result.durationMs);
    }
  });

  it('reports errors with the lines of the document', async () => {
    const { project, preview } = await setup(PROJECT);
    const source = `% a comment
\\begin{tikzpicture}
  \\node {ok};
  \\node {\\nothing};
\\end{tikzpicture}
`;
    const result = await preview.preview({
      file: project.resolve('figures/model.tikz'),
      source,
      figureIndex: 0,
    });
    expect(result).toMatchObject({
      ok: false,
      kind: 'failed',
      problems: [{ line: 4, message: 'Undefined control sequence \\nothing.' }],
    });
  });

  it('maps lines in a document with its own preamble, and names a broken preamble', async () => {
    const own = `\\documentclass{standalone}
\\usepackage{tikz}
\\newcommand{\\hello}{hello}
\\begin{document}
\\def\\there{there}
\\begin{tikzpicture}
  \\node {\\hello\\ \\there};
  \\draw (0,0) -- (nowhere);
\\end{tikzpicture}
\\end{document}
`;
    const { project, preview } = await setup({ 'own.tex': own });
    const file = project.resolve('own.tex');
    const bad = await preview.preview({ file, source: own, figureIndex: 0 });
    expect(bad).toMatchObject({ ok: false, kind: 'failed' });
    if (!bad.ok) expect(bad.problems[0]?.line).toBe(8);
    const good = await preview.preview({
      file,
      source: own.replace('(nowhere)', '(1,1)'),
      figureIndex: 0,
    });
    expect(good).toMatchObject({ ok: true });
    const preamble = own.replace(
      '\\usepackage{tikz}',
      '\\usepackage{tikz}\\usepackage{nosuchpackage}',
    );
    const missing = await preview.preview({ file, source: preamble, figureIndex: 0 });
    expect(missing).toMatchObject({ ok: false, kind: 'failed' });
    if (!missing.ok) expect(missing.problems[0]?.message).toContain('nosuchpackage.sty');
  });

  it('compiles inside a venue paper, with and without a dumped preamble', async () => {
    const paper = await readFile(path.join(resources, 'templates/neurips/main.tex'), 'utf8');
    const { project, preview } = await setup({ 'main.tex': paper, 'figures/.keep': '' });
    await cp(
      path.join(resources, 'templates/neurips/neurips_2026.sty'),
      project.resolve('neurips_2026.sty'),
    );
    const source = '\\begin{tikzpicture}\\node[draw]{width \\the\\textwidth};\\end{tikzpicture}\n';
    const request = { file: project.resolve('figures/a.tikz'), source, figureIndex: 0 };
    const result = await preview.preview(request);
    expect(result).toMatchObject({ ok: true });
    const again = await preview.preview(request);
    expect(again).toMatchObject({ ok: true });
    if (again.ok) console.log('neurips ms', again.durationMs);
  });

  it('does not reuse a dumped preamble when a local class it loaded has changed', async () => {
    const cls = (word: string): string =>
      `\\ProvidesClass{house}\\LoadClass{article}\\def\\word{${word}}\n`;
    const source = `\\documentclass{house}
\\usepackage{tikz}
\\begin{document}
\\begin{tikzpicture}\\node{\\word};\\end{tikzpicture}
\\end{document}
`;
    const { project, preview } = await setup({ 'a.tex': source, 'house.cls': cls('i') });
    const request = { file: project.resolve('a.tex'), source, figureIndex: 0 };
    const width = async (): Promise<number> => {
      const result = await preview.preview(request);
      if (!result.ok) throw new Error(result.problems[0]?.message);
      return Number(/width=["']([\d.]+)/.exec(result.svg)?.[1]);
    };
    const narrow = await width();
    await writeFile(project.resolve('house.cls'), cls('wwwwwwwwww'));
    expect(await width()).toBeGreaterThan(narrow + 20);
  });

  it('falls back to a full compile with fontspec under lualatex', async () => {
    if (!has('lualatex') || !poppler) return;
    const source = `\\documentclass{article}
\\usepackage{fontspec}
\\usepackage{tikz}
\\begin{document}
\\begin{tikzpicture}\\node{lua};\\end{tikzpicture}
\\end{document}
`;
    const { project, preview } = await setup({ 'lua.tex': source });
    const result = await preview.preview({
      file: project.resolve('lua.tex'),
      source,
      figureIndex: 0,
    });
    expect(result).toMatchObject({ ok: true });
  });

  it('cancels the older preview of a file, and a cancelled one says so', async () => {
    const { project, preview } = await setup(PROJECT);
    const request = {
      file: project.resolve('figures/model.tikz'),
      source: PICTURE,
      figureIndex: 0,
    };
    const older = preview.preview(request);
    const newer = preview.preview(request);
    expect(await older).toMatchObject({ ok: false, kind: 'cancelled' });
    expect(await newer).toMatchObject({ ok: true });
    const token = new CancellationTokenSource();
    const pending = preview.preview(request, token.token);
    token.cancel();
    expect(await pending).toMatchObject({ ok: false, kind: 'cancelled' });
  });

  it('stops a picture that never finishes', async () => {
    const { project, workspace } = await setup(PROJECT);
    const { TikzPreviewService } = await import('../../src/tikz/TikzPreviewService');
    const quick = new TikzPreviewService(workspace, { timeLimitMs: 4000 });
    const source = '\\begin{tikzpicture}\\def\\x{\\x}\\x\\end{tikzpicture}\n';
    const result = await quick.preview({
      file: project.resolve('figures/model.tikz'),
      source,
      figureIndex: 0,
    });
    expect(result).toMatchObject({
      ok: false,
      problems: [{ message: 'TeX took too long and was stopped.' }],
    });
  });

  it.skipIf(!poppler)('exports pdf, png, svg and a standalone file that compiles', async () => {
    const { project, preview } = await setup(PROJECT);
    const request = {
      file: project.resolve('figures/model.tikz'),
      source: PICTURE,
      figureIndex: 0,
    };
    for (const [format, magic] of [
      ['pdf', '%PDF'],
      ['png', '\x89PNG'],
      ['svg', '<?xml'],
    ] as const) {
      const result = await preview.export(request, format);
      expect(result).toMatchObject({ ok: true });
      if (result.ok)
        expect(Buffer.from(result.data).toString('latin1').startsWith(magic)).toBe(true);
    }
    const standalone = await preview.export(request, 'tex');
    expect(standalone).toMatchObject({ ok: true });
    if (!standalone.ok) return;
    const out = await temp.create();
    await writeFile(out.resolve('s.tex'), standalone.data);
    execFileSync(
      'pdflatex',
      ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', 's.tex'],
      {
        cwd: out.dir,
        stdio: 'ignore',
      },
    );
  });

  it.skipIf(!has('rsvg-convert') || !poppler)(
    'imports SVG as PDF, draws it, and never leaves the project',
    async () => {
      const { project, workspace, preview } = await setup(PROJECT);
      const graphics = workspace.get(TikzGraphicsServiceKey);
      const file = project.resolve('figures/model.tikz');
      const added = await graphics.importImage(file, {
        name: 'My Logo.svg',
        data: Buffer.from(SVG),
      });
      expect(added).toMatchObject({
        ok: true,
        image: { path: 'My-Logo.pdf', asset: { status: 'resolved' } },
      });
      expect(await readFile(project.resolve('img/My-Logo.svg'), 'utf8')).toBe(SVG);
      // Without the SVG next to it the PDF is converted for drawing.
      await mkdir(project.resolve('other'), { recursive: true });
      await cp(project.resolve('img/My-Logo.pdf'), project.resolve('img/plain.pdf'));
      const loaded = await graphics.load(file, ['plain']);
      expect(loaded['plain']).toMatchObject({ status: 'resolved', mimeType: 'image/svg+xml' });
      const asset = loaded['plain'];
      if (asset?.status === 'resolved') expect(asset.widthPt).toBeCloseTo(30.11, 0);
      const compiled = await preview.preview({
        file,
        source: '\\begin{tikzpicture}\\node{\\includegraphics{plain}};\\end{tikzpicture}\n',
        figureIndex: 0,
      });
      expect(compiled).toMatchObject({ ok: true });

      const outside = await temp.create(undefined, { files: { 'secret.png': PNG } });
      await symlink(outside.resolve('secret.png'), project.resolve('img/link.png'));
      const refused = await graphics.load(file, [
        'link.png',
        path.relative(project.dir, outside.resolve('secret.png')),
      ]);
      expect(Object.values(refused).map((a) => a.status)).toEqual(['unsupported', 'unsupported']);
    },
  );
});
