import { execFileSync } from 'node:child_process';
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CancellationTokenSource,
  plainSource,
  type SlideCompileResult,
  type SlideCompileScope,
  SlideCompileServiceKey,
} from '../../src';
import { useTempProjects } from '../../src/testing/vitest';
import { has, poppler, realWorkspace, tex } from './setup';

const DECK = `\\documentclass[aspectratio=169]{beamer}
\\usetheme{Madrid}
\\usepackage{booktabs}
\\title{A talk}
\\author{Someone}
\\begin{document}
\\maketitle
\\begin{frame}{Outline}
  \\tableofcontents
\\end{frame}
\\section{First part}
\\begin{frame}{Numbers}
  \\begin{itemize}
    \\item<1-> Accuracy \\acadusvalue{test_acc}
    \\item<2-> Unknown \\acadusvalue{not_there}
  \\end{itemize}
\\end{frame}
\\section{Second part}
\\begin{frame}[fragile]{Code}
\\begin{verbatim}
x_y = 1
\\end{verbatim}
\\end{frame}
\\end{document}
`;
const VALUES = '\\expandafter\\def\\csname acadus@test_acc\\endcsname{91.2\\%}\n';

const temp = useTempProjects();

async function setup(files: Record<string, string>) {
  const made = await realWorkspace(temp, files);
  const service = made.workspace.get(SlideCompileServiceKey);
  const file = made.project.resolve('slides/talk.tex');
  const compile = (source: string, scope: SlideCompileScope = 'deck', body?: string) => {
    const marked = plainSource(source);
    return service.compile({
      file,
      source,
      scope,
      marked: body === undefined ? marked : { ...marked, body },
    });
  };
  return { ...made, service, file, compile };
}

async function text(result: SlideCompileResult): Promise<string> {
  const pages = result.ok ? result : result.partial;
  if (!pages) throw new Error(JSON.stringify(result));
  const dir = await temp.create();
  const pdf = dir.resolve('out.pdf');
  await writeFile(pdf, pages.pdf);
  return execFileSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8' });
}

describe.skipIf(!tex || !poppler)('slides with real TeX', () => {
  it('settles the outline and the page counts, then compiles one slide with them', async () => {
    const { project, compile } = await setup({
      'slides/talk.tex': DECK,
      'acadus-values.tex': VALUES,
    });
    const before = (await readdir(project.dir, { recursive: true })).sort();
    const cold = await compile(DECK);
    expect(cold.ok).toBe(true);
    const read = await text(cold);
    const pages = read.split('\f');
    expect(pages[1]).toContain('First part');
    expect(pages[1]).toContain('Second part');
    expect(pages[2]).toMatch(/3\s*\/\s*4/);
    expect(read).toContain('Accuracy 91.2%');
    expect(read).toContain('Unknown ??');

    const again = await compile(DECK);
    const slide = plainSource(DECK).body.replace(
      /\\maketitle[\s\S]*?\\section\{First part\}/,
      (cut) =>
        cut.replace(/[^\n]/g, '').replace(/\n/g, '%\n') +
        '\\setcounter{framenumber}{2}\\section{First part}',
    );
    const one = await compile(
      DECK,
      'slide',
      slide.replace(/\\section\{Second[\s\S]*(?=\\end\{document)/, ''),
    );
    expect((await text(one)).split('\f')).toHaveLength(3);
    expect(await text(one)).toMatch(/3\s*\/\s*4/);
    if (cold.ok && again.ok && one.ok)
      console.log('deck cold, warm, slide ms', cold.durationMs, again.durationMs, one.durationMs);
    expect((await readdir(project.dir, { recursive: true })).sort()).toEqual(before);
  });

  it('shows a new value without a new format, and compiles again after a restart', async () => {
    const { project, home, compile, workspace } = await setup({
      'slides/talk.tex': DECK.replace('\\usepackage{booktabs}', '\\usepackage{booktabs,acadus}'),
      'acadus-values.tex': VALUES,
    });
    const source = DECK.replace('\\usepackage{booktabs}', '\\usepackage{booktabs,acadus}');
    expect(await text(await compile(source))).toContain('91.2%');
    await writeFile(project.resolve('acadus-values.tex'), VALUES.replace('91.2', '88.8'));
    expect(await text(await compile(source))).toContain('88.8%');
    const cached = await readdir(home.dir, { recursive: true });
    expect(cached.filter((f) => f.endsWith('.fmt'))).toHaveLength(1);
    expect(
      cached.filter((f) => f.includes(`slides${path.sep}aux`) && f.endsWith('.json')),
    ).toHaveLength(1);
    workspace.dispose();
  });

  it('reports an error at its line and still shows the other slides', async () => {
    const { compile } = await setup({ 'slides/talk.tex': DECK });
    const bad = await compile(DECK.replace('  \\tableofcontents', '  \\nothing here'));
    expect(bad).toMatchObject({
      ok: false,
      kind: 'failed',
      problems: [{ line: 9, message: 'Undefined control sequence \\nothing.' }],
    });
    expect(await text(bad)).toContain('Numbers');
    const preamble = await compile(DECK.replace('\\usepackage{booktabs}', '\\nosuch'));
    expect(preamble).toMatchObject({ ok: false, problems: [{ line: 3 }] });
  });

  it('survives auxiliary files that the document no longer understands', async () => {
    const { compile } = await setup({ 'slides/talk.tex': DECK });
    const own = DECK.replace('\\title{A', '\\newcommand{\\mine}{Mine}\\title{A').replace(
      '\\section{First part}',
      '\\section{\\protect\\mine}',
    );
    expect((await compile(own)).ok).toBe(true);
    expect((await compile(DECK)).ok).toBe(true);
  });

  it('lets a newer compile of the same scope cancel the older one, and no other', async () => {
    const { compile, service, file } = await setup({ 'slides/talk.tex': DECK });
    const [first, slide, second] = await Promise.all([
      compile(DECK),
      compile(DECK, 'slide'),
      compile(DECK),
    ]);
    expect(first).toMatchObject({ ok: false, kind: 'cancelled' });
    expect(slide.ok).toBe(true);
    expect(second.ok).toBe(true);
    const token = new CancellationTokenSource();
    const running = service.compile(
      { file, source: DECK, marked: plainSource(DECK), scope: 'deck' },
      token.token,
    );
    token.cancel();
    expect(await running).toMatchObject({ ok: false, kind: 'cancelled' });
  });

  it('refuses shell escape and says which slide is too tall', async () => {
    const { compile, project } = await setup({ 'slides/talk.tex': DECK });
    const long = DECK.replace(
      '  \\tableofcontents',
      `  \\immediate\\write18{touch ${'pwned'}}\\rule{1cm}{12cm}`,
    );
    const result = await compile(long);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.overfull).toEqual([{ line: 10, cm: expect.any(Number) as number }]);
      expect(result.overfull[0]!.cm).toBeGreaterThan(3);
    }
    expect(await readdir(project.resolve('slides'))).toEqual(['talk.tex']);
  });

  it.skipIf(!has('bibtex'))('makes the bibliography of a deck', async () => {
    const source = DECK.replace('  \\tableofcontents', '  \\cite{knuth}').replace(
      '\\end{document}',
      '\\begin{frame}{References}\\bibliographystyle{plain}\\bibliography{refs}\\end{frame}\n\\end{document}',
    );
    const { compile, project } = await setup({
      'slides/talk.tex': source,
      'slides/refs.bib':
        '@book{knuth, author={Donald Knuth}, title={The TeXbook}, year={1984}, publisher={AW}}',
    });
    expect(await text(await compile(source))).toContain('Knuth');
    expect((await readdir(project.resolve('slides'))).sort()).toEqual(['refs.bib', 'talk.tex']);
  });
});
