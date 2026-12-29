import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { deckPath, isDeck, latexText, slideAt, slideStarts } from '../../../src/slides/deck';
import { slidesCsp, slidesHtml } from '../../../src/slides/html';
import {
  changesOf,
  compileOf,
  exportName,
  exportSummary,
  fileOf,
  settingsOf,
} from '../../../src/slides/messages';
import { PresentationServer, writePresentation } from '../../../src/slides/present';
import { deckReads } from '../../../src/slides/reads';

const DECK =
  '\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{A}\nx\n\\end{frame}\n\\begin{frame}{B}\ny\n\\end{frame}\n\\end{document}\n';

describe('a deck', () => {
  it('is a Beamer document or a part with slides, and no other document', () => {
    for (const yes of [
      DECK,
      '\\documentclass[aspectratio=169]{beamer}',
      '\\documentclass [10pt]\n{ beamer }',
      '\\section{Part}\n\\begin{frame}\nx\n\\end{frame}',
    ])
      expect(isDeck(yes), yes).toBe(true);
    for (const no of [
      '',
      '\\documentclass{article}\nWe made it with beamer.',
      '% \\documentclass{beamer}\n\\documentclass{article}',
      '\\documentclass{article}\n\\begin{frame}\n\\end{frame}',
      'The beamer class',
      '% \\begin{frame}',
    ])
      expect(isDeck(no), no).toBe(false);
  });

  it('knows its slide at each offset', () => {
    const starts = slideStarts(DECK);
    expect(starts.map((at) => DECK.slice(at, at + 16))).toEqual([
      '\\begin{frame}{A}',
      '\\begin{frame}{B}',
    ]);
    expect([0, starts[0]! + 3, starts[1]!, DECK.length].map((at) => slideAt(DECK, at))).toEqual([
      0, 0, 1, 1,
    ]);
    expect(slideAt('', 0)).toBe(0);
  });

  it('is created inside the project, under a plain name', () => {
    expect(deckPath('slides')).toBe('slides.tex');
    expect(deckPath(' talks\\2026/My talk.TEX ')).toBe('talks/2026/My talk.tex');
    for (const bad of ['', '/etc/x', '../x', 'a/../../x', 'C:\\x', 'a//b', '.hidden', 'a%b', 'x.'])
      expect(deckPath(bad), bad).toBeUndefined();
  });

  it('gets its title as text, not as LaTeX', () => {
    expect(latexText('100% \\input{x} & a_b ~ ^ {$#}')).toBe(
      '100\\% \\textbackslash{}input\\{x\\} \\& a\\_b \\textasciitilde{} \\textasciicircum{} \\{\\$\\#\\}',
    );
  });
});

describe('messages of the page', () => {
  it('need changes that are changes', () => {
    const range = { from: 1, to: 2 };
    expect(changesOf({ changes: [{ range, text: 'a\r\nb' }] })).toEqual([{ range, text: 'a\nb' }]);
    expect(changesOf({ changes: [] })).toEqual([]);
    for (const bad of [
      undefined,
      {},
      { changes: 'x' },
      { changes: [{ range, text: 4 }] },
      { changes: [null] },
      { changes: Array.from({ length: 5001 }, () => ({ range, text: '' })) },
    ])
      expect(changesOf(bad)).toBeUndefined();
  });

  it('need a source and a scope to compile, and a short plain lane if any', () => {
    const source = { preamble: 'p', body: 'b' };
    expect(compileOf({ source, scope: 'deck' })).toEqual({ source, scope: 'deck', lane: '' });
    expect(compileOf({ source, scope: 'layer', lane: '3' })?.lane).toBe('3');
    for (const bad of [
      null,
      { source },
      { source, scope: 'all' },
      { source: 'x', scope: 'deck' },
      { source, scope: 'layer', lane: 3 },
      { source, scope: 'layer', lane: '../x' },
      { source, scope: 'layer', lane: 'x'.repeat(65) },
      { source, scope: 'layer', lane: 'a\u0000b' },
    ])
      expect(compileOf(bad)).toBeUndefined();
  });

  it('name an export without a folder', () => {
    expect(exportName('Talk.pptx', 'pptx')).toBe('Talk.pptx');
    expect(exportName('../../etc/passwd', 'pdf')).toBe('passwd.pdf');
    expect(exportName('C:\\x\\a:b*?.pdf', 'pdf')).toBe('ab.pdf');
    expect(exportName('...', 'pdf')).toBe('slides.pdf');
    expect(exportName('a\u0000\nb', 'pdf')).toBe('ab.pdf');
    expect(exportName('x'.repeat(500), 'pdf')).toHaveLength(204);
  });

  it('save only the two kinds of file, with something in them', () => {
    const dataBase64 = Buffer.from('PK').toString('base64');
    expect(fileOf({ suggestedName: 'a', extension: 'pptx', dataBase64 })).toMatchObject({
      name: 'a.pptx',
      extension: 'pptx',
    });
    expect(fileOf({ suggestedName: 'a', extension: 'sh', dataBase64 })).toBeUndefined();
    expect(fileOf({ suggestedName: 'a', extension: 'pdf', dataBase64: '' })).toBeUndefined();
  });

  it('set only the settings that exist', () => {
    expect(settingsOf({ snap: false, grid: 'yes', other: true })).toEqual({ snap: false });
    expect(settingsOf(undefined)).toEqual({});
  });

  it('describe an export for the log, whatever they contain', () => {
    expect(exportSummary({ slides: 3, pictures: [{}, {}], warnings: [] })).toBe(
      '3 slides exported to PowerPoint, 2 parts as pictures, 0 warnings.',
    );
    expect(exportSummary(null)).toContain('0 slides');
  });
});

describe('files that change on disk', () => {
  const deck = {
    file: '/p/talks/talk.tex',
    rootDir: '/p/talks',
    text: '\\usetheme{focus}\\includegraphics{plots/curve}\\bibliography{refs}',
  };
  it('matter when the deck names them or could use them', () => {
    for (const yes of [
      '/p/talks/plots/curve.pdf',
      '/p/other/curve.png',
      '/p/talks/beamerthemefocus.sty',
      '/p/refs.bib',
      '/p/talks/logo.png',
      '/p/talks/beamercolorthememine.sty',
    ])
      expect(deckReads(deck, yes), yes).toBe(true);
    for (const no of [
      '/p/talks/talk.pdf',
      '/p/talks/handout.pdf',
      '/p/figures/logo.png',
      '/p/talks/.cache/logo.png',
      '/p/other.bib',
      '/p/train.py',
      '/p/other/cur.png',
    ])
      expect(deckReads(deck, no), no).toBe(false);
  });
});

describe('the page', () => {
  const html = slidesHtml({
    cspSource: 'https://assets.test',
    assetBase: 'https://assets.test/slides',
    pdfBase: 'https://assets.test/pdf',
    nonce: 'N',
    title: 'a<b>.tex',
    state: { uri: 'file:///x</script>.tex', slide: 2 },
  });

  it('runs only our scripts and reaches no other host', () => {
    const csp = slidesCsp('https://assets.test', 'N');
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'nonce-N' 'wasm-unsafe-eval'");
    expect(csp).not.toMatch(/'unsafe-(eval|inline)'/);
    expect(csp).not.toMatch(/\*|https?:(?!\/\/assets\.test)/);
    expect(html).toContain(csp);
  });

  it('names the folder of the PDF viewer for pdf.js, which the package ships once', () => {
    expect(html).toContain('data-pdf-base="https://assets.test/pdf"');
  });

  it('escapes names of files', () => {
    expect(html).toContain('<title>a&#60;b&#62;.tex</title>');
    expect(html).toContain('\\u003c/script>');
  });
});

describe('a presentation', () => {
  const folders: string[] = [];
  const folder = async () => {
    const made = await mkdtemp(path.join(tmpdir(), 'acadus-present-'));
    folders.push(made);
    return path.join(made, 'present');
  };
  afterEach(async () => {
    for (const f of folders.splice(0)) await rm(f, { recursive: true, force: true });
  });

  it('has one file for each deck, private to the user', async () => {
    const at = await folder();
    const first = await writePresentation(at, 'file:///a.tex', 'one');
    expect(await writePresentation(at, 'file:///a.tex', 'two')).toBe(first);
    expect(await writePresentation(at, 'file:///b.tex', 'three')).not.toBe(first);
    expect(await readFile(first, 'utf8')).toBe('two');
    expect(await readdir(at)).toHaveLength(2);
    if (process.platform !== 'win32') expect((await stat(first)).mode & 0o077).toBe(0);
  });

  it('does not pile up', async () => {
    const at = await folder();
    await writePresentation(at, 'deck', 'x');
    for (let i = 0; i < 30; i++) {
      await writeFile(path.join(at, `old${i}.html`), 'x');
      await utimes(path.join(at, `old${i}.html`), i + 1, i + 1);
    }
    const file = await writePresentation(at, 'deck', 'y');
    const left = await readdir(at);
    expect(left).toHaveLength(20);
    expect(left).toContain(path.basename(file));
    expect(left).not.toContain('old0.html');
  });

  it('is served under a secret address only', async () => {
    const file = await writePresentation(await folder(), 'deck', '<p>slides</p>');
    const server = new PresentationServer();
    try {
      const url = await server.urlOf(file);
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{48}$/);
      expect(await server.urlOf(file)).toBe(url);
      const answer = await fetch(url);
      expect(await answer.text()).toBe('<p>slides</p>');
      expect(answer.headers.get('content-type')).toBe('text/html; charset=utf-8');
      const { origin } = new URL(url);
      for (const other of ['/', '/x', `/${path.basename(file)}`, '/../../etc/hosts'])
        expect((await fetch(origin + other)).status).toBe(404);
      expect((await fetch(url, { method: 'POST' })).status).toBe(404);
    } finally {
      server.dispose();
    }
  });
});
