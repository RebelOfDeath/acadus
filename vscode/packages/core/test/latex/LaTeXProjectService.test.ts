import { describe, expect, it } from 'vitest';
import { LaTeXProjectServiceKey } from '../../src/latex';
import { latexWorkspace } from './helpers';

const rootOf = async (ctx: ReturnType<typeof latexWorkspace>) =>
  ctx.workspace.get(LaTeXProjectServiceKey).findRootDocument();

describe('LaTeXProjectServiceTest (ported, MAN-35, MAN-36)', () => {
  it('testConfiguredRootDocumentWinsOverDetection', async () => {
    const ctx = latexWorkspace({
      'a/draft.tex': '\\documentclass{article}\n% !TEX root = draft.tex\n',
      'paper/main.tex': '\\documentclass{article}\n',
    });
    await ctx.platform.settings.update('acadus.latex.rootDocument', 'paper/main.tex', 'workspace');
    expect(await rootOf(ctx)).toBe('/project/paper/main.tex');
  });

  it('testMissingConfiguredRootFallsBackToDetection', async () => {
    const ctx = latexWorkspace({ 'paper/main.tex': '\\documentclass{article}\n' });
    await ctx.platform.settings.update(
      'acadus.latex.rootDocument',
      'paper/renamed.tex',
      'workspace',
    );
    expect(await rootOf(ctx)).toBe('/project/paper/main.tex');
  });

  it('testFileMagicCommentStillWinsForThatFile', async () => {
    const ctx = latexWorkspace({
      'paper/ch1.tex': '% !TEX root = book.tex\nText.\n',
      'paper/book.tex': '\\documentclass{book}\n\\input{ch1}\n',
      'paper/main.tex': '\\documentclass{article}\n',
    });
    await ctx.platform.settings.update('acadus.latex.rootDocument', 'paper/main.tex', 'workspace');
    const root = await ctx.workspace
      .get(LaTeXProjectServiceKey)
      .resolveRootFor('/project/paper/ch1.tex');
    expect(root).toBe('/project/paper/book.tex');
  });
});

describe('root document detection (MAN-35)', () => {
  it('with no setting and two documentclass files, the first in walk order wins', async () => {
    const ctx = latexWorkspace({
      'b/second.tex': '\\documentclass{article}',
      'a/first.tex': '\\documentclass{article}',
    });
    expect(await rootOf(ctx)).toBe('/project/a/first.tex');
  });

  it('a magic comment is found before a documentclass file that comes earlier', async () => {
    const ctx = latexWorkspace({
      'a/first.tex': '\\documentclass{article}',
      'b/chapter.tex': '% !TEX root = ../c/main.tex\nText',
      'c/main.tex': '\\documentclass{article}',
    });
    expect(await rootOf(ctx)).toBe('/project/c/main.tex');
  });

  it('the magic comment is case-insensitive, trimmed and read from the file folder then the project root', async () => {
    const ctx = latexWorkspace({
      'sub/chapter.tex': '%   !tex ROOT =  paper/main.tex   \nText',
      'paper/main.tex': '\\documentclass{article}',
    });
    expect(await rootOf(ctx)).toBe('/project/paper/main.tex');
  });

  it('a first file whose magic comment cannot be resolved yields nothing, and detection moves on to documentclass', async () => {
    const ctx = latexWorkspace({
      'a/chapter.tex': '% !TEX root = missing.tex\nText',
      'b/main.tex': '\\documentclass{article}',
    });
    expect(await rootOf(ctx)).toBe('/project/b/main.tex');
  });

  it("only the first file's magic comment is consulted", async () => {
    const ctx = latexWorkspace({
      'a/one.tex': '% !TEX root = missing.tex',
      'b/two.tex': '% !TEX root = ../c/real.tex',
      'c/real.tex': 'no documentclass here',
      'z/doc.tex': '\\documentclass{article}',
    });
    expect(await rootOf(ctx)).toBe('/project/z/doc.tex');
  });

  it('a configured root that is a folder is not used', async () => {
    const ctx = latexWorkspace({ 'paper/main.tex': '\\documentclass{article}', 'figs/x.tex': '' });
    await ctx.platform.settings.update('acadus.latex.rootDocument', 'figs', 'workspace');
    expect(await rootOf(ctx)).toBe('/project/paper/main.tex');
  });

  it('there is no root in a project without documentclass or magic comment, or without tex files', async () => {
    expect(await rootOf(latexWorkspace({ 'a.tex': 'text' }))).toBeUndefined();
    expect(await rootOf(latexWorkspace())).toBeUndefined();
  });

  it('reads unsaved editor text through Documents', async () => {
    const ctx = latexWorkspace({ 'a.tex': 'nothing yet' });
    await ctx.platform.documents.open('/project/a.tex');
    ctx.platform.documents.typeInto('/project/a.tex', '\\documentclass{article}');
    expect(await rootOf(ctx)).toBe('/project/a.tex');
  });

  it('a root path with spaces and unicode', async () => {
    const ctx = latexWorkspace({ 'Mein Paper/Hauptdatei ü.tex': '\\documentclass{article}' });
    expect(await rootOf(ctx)).toBe('/project/Mein Paper/Hauptdatei ü.tex');
  });
});

describe('resolveRootFor (MAN-36)', () => {
  const service = (ctx: ReturnType<typeof latexWorkspace>) =>
    ctx.workspace.get(LaTeXProjectServiceKey);

  it('a chapter included from book.tex resolves to book.tex with no comment and no setting', async () => {
    const ctx = latexWorkspace({
      'paper/book.tex': '\\documentclass{book}\n\\input{sections/intro}',
      'paper/sections/intro.tex': 'Intro',
    });
    expect(await service(ctx).resolveRootFor('/project/paper/sections/intro.tex')).toBe(
      '/project/paper/book.tex',
    );
  });

  it('a standalone file with documentclass resolves to itself, one without resolves to nothing', async () => {
    const ctx = latexWorkspace({ 'x/solo.tex': '\\documentclass{article}', 'x/loose.tex': 'text' });
    expect(await service(ctx).resolveRootFor('/project/x/solo.tex')).toBe('/project/x/solo.tex');
    expect(await service(ctx).resolveRootFor('/project/x/loose.tex')).toBeUndefined();
  });

  it('the own magic comment must point at an existing file, else the next rules apply', async () => {
    const ctx = latexWorkspace({
      'p/ch.tex': '% !TEX root = nope.tex\n',
      'p/main.tex': '\\documentclass{article}\n\\input{ch}',
    });
    expect(await service(ctx).resolveRootFor('/project/p/ch.tex')).toBe('/project/p/main.tex');
  });

  it('the configured root is used for a file that nothing includes', async () => {
    const ctx = latexWorkspace({ 'p/main.tex': '\\documentclass{article}', 'p/orphan.tex': 'x' });
    await ctx.platform.settings.update('acadus.latex.rootDocument', 'p/main.tex', 'workspace');
    expect(await service(ctx).resolveRootFor('/project/p/orphan.tex')).toBe('/project/p/main.tex');
  });
});

describe('include closure (MAN-37)', () => {
  const closure = async (ctx: ReturnType<typeof latexWorkspace>, root: string, fromDisk = false) =>
    (await ctx.workspace.get(LaTeXProjectServiceKey).resolveIncludedFiles(root, { fromDisk })).map(
      (f) => f.slice('/project/'.length),
    );

  it('follows \\input, \\include and \\subfile, appending .tex, in order', async () => {
    const ctx = latexWorkspace({
      'main.tex':
        '\\input{sections/intro}\n\\include{sections/results}\n\\subfile{sections/extra.tex}',
      'sections/intro.tex': 'a',
      'sections/results.tex': 'b',
      'sections/extra.tex': 'c',
    });
    expect(await closure(ctx, '/project/main.tex')).toEqual([
      'main.tex',
      'sections/intro.tex',
      'sections/results.tex',
      'sections/extra.tex',
    ]);
  });

  it('a file that includes itself, and a cycle, terminate', async () => {
    const ctx = latexWorkspace({
      'a.tex': '\\input{a}',
      'b.tex': '\\input{c}',
      'c.tex': '\\input{b}',
    });
    expect(await closure(ctx, '/project/a.tex')).toEqual(['a.tex']);
    expect(await closure(ctx, '/project/b.tex')).toEqual(['b.tex', 'c.tex']);
  });

  it('follows \\import and \\subimport, including an empty directory', async () => {
    const ctx = latexWorkspace({
      'main.tex': '\\import{chapters/}{one}\n\\subimport{}{two}\n\\import{ch}{three.tex}',
      'chapters/one.tex': '',
      'two.tex': '',
      'ch/three.tex': '',
    });
    expect(await closure(ctx, '/project/main.tex')).toEqual([
      'main.tex',
      'chapters/one.tex',
      'two.tex',
      'ch/three.tex',
    ]);
  });

  it('all \\input of a file come before its \\import, whatever their order in the text', async () => {
    const ctx = latexWorkspace({
      'main.tex': '\\import{d}{imp}\n\\input{inp}',
      'd/imp.tex': '',
      'inp.tex': '',
    });
    expect(await closure(ctx, '/project/main.tex')).toEqual(['main.tex', 'inp.tex', 'd/imp.tex']);
  });

  it('resolves against the including file folder, then the project root', async () => {
    const ctx = latexWorkspace({
      'paper/main.tex': '\\input{local}\n\\input{shared/common}',
      'paper/local.tex': '',
      'shared/common.tex': '',
    });
    expect(await closure(ctx, '/project/paper/main.tex')).toEqual([
      'paper/main.tex',
      'paper/local.tex',
      'shared/common.tex',
    ]);
  });

  it('ignores a folder, a missing file, and a path with spaces resolves', async () => {
    const ctx = latexWorkspace({
      'main.tex': '\\input{dir}\n\\input{missing}\n\\input{my chapter/ü one}',
      'dir.tex/readme.txt': 'a folder named like a tex file',
      'my chapter/ü one.tex': '',
    });
    expect(await closure(ctx, '/project/main.tex')).toEqual(['main.tex', 'my chapter/ü one.tex']);
  });

  it('follows includes inside comments, as written', async () => {
    const ctx = latexWorkspace({ 'main.tex': '% \\input{hidden}', 'hidden.tex': '' });
    expect(await closure(ctx, '/project/main.tex')).toEqual(['main.tex', 'hidden.tex']);
  });

  it('does not take \\includegraphics for an include', async () => {
    const ctx = latexWorkspace({
      'main.tex': '\\includegraphics{x} \\inputminted{python}{y}',
      'x.tex': '',
    });
    expect(await closure(ctx, '/project/main.tex')).toEqual(['main.tex']);
  });

  it('a root that does not exist is its own closure; unsaved includes count unless reading from disk', async () => {
    const ctx = latexWorkspace({ 'main.tex': 'plain', 'new.tex': '' });
    expect(await closure(ctx, '/project/gone.tex')).toEqual(['gone.tex']);
    await ctx.platform.documents.open('/project/main.tex');
    ctx.platform.documents.typeInto('/project/main.tex', '\\input{new}');
    expect(await closure(ctx, '/project/main.tex')).toEqual(['main.tex', 'new.tex']);
    expect(await closure(ctx, '/project/main.tex', true)).toEqual(['main.tex']);
  });
});
