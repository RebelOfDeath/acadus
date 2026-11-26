import { describe, expect, it } from 'vitest';
import { TexFilesKey } from '../../src/latex';
import { latexWorkspace } from './helpers';

const names = (files: string[]) => files.map((f) => f.slice('/project/'.length));

describe('TexFiles (XC-35, MAN-05)', () => {
  it('testTexFilesFollowsCreatedFilesAndSkipsVirtualenvsAndExcludedFolders', async () => {
    const ctx = latexWorkspace({
      'paper/main.tex': '\\documentclass{article}',
      'venv/pyvenv.cfg': 'home = /usr/bin',
      'venv/lib/site/doc.tex': '\\documentclass{article}',
      'build/out.tex': '\\documentclass{article}',
      '.hidden/x.tex': 'x',
      'node_modules/z.tex': 'x',
      'a/__pycache__/q.tex': 'x',
      'lib/site-packages/s.tex': 'x',
      '.dot.tex': 'x',
    });
    const texFiles = ctx.workspace.get(TexFilesKey);
    // `build` stands for a folder excluded through files.exclude.
    texFiles.setExclusion((relative) => relative === 'build');
    expect(names(await texFiles.all())).toEqual(['paper/main.tex']);

    await ctx.platform.fs.writeFile(ctx.abs('paper/intro.tex'), 'Hello');
    ctx.platform.events.emit('filesChanged', { paths: ['paper/intro.tex'] });
    await settle();
    expect(names(await texFiles.all())).toEqual(['paper/intro.tex', 'paper/main.tex']);

    await ctx.platform.fs.remove(ctx.abs('paper/intro.tex'));
    ctx.platform.events.emit('filesChanged', { paths: ['paper/intro.tex'] });
    await settle();
    expect(names(await texFiles.all())).toEqual(['paper/main.tex']);
  });

  it('editing a file does not walk again, and the stamp stays', async () => {
    const ctx = latexWorkspace({ 'paper/main.tex': 'a', 'paper/ch.tex': 'b' });
    const texFiles = ctx.workspace.get(TexFilesKey);
    await texFiles.all();
    const stamp = texFiles.structureStamp();
    const walks = texFiles.walkCount;
    await ctx.platform.fs.writeFile(ctx.abs('paper/ch.tex'), 'changed');
    ctx.platform.events.emit('filesChanged', { paths: ['paper/ch.tex', 'paper/main.tex'] });
    await settle();
    await texFiles.all();
    expect(texFiles.walkCount).toBe(walks);
    expect(texFiles.structureStamp()).toBe(stamp);
  });

  it('a created or deleted folder invalidates; a folder in a skipped place does not', async () => {
    const ctx = latexWorkspace({ 'paper/main.tex': 'a', 'node_modules/x/y.tex': 'x' });
    const texFiles = ctx.workspace.get(TexFilesKey);
    await texFiles.all();
    const stamp = texFiles.structureStamp();

    await ctx.platform.fs.mkdir(ctx.abs('node_modules/newdir'));
    ctx.platform.events.emit('filesChanged', { paths: ['node_modules/newdir'] });
    await settle();
    expect(texFiles.structureStamp()).toBe(stamp);

    await ctx.platform.fs.writeFile(ctx.abs('chapters/one.tex'), 'x');
    ctx.platform.events.emit('filesChanged', { paths: ['chapters', 'chapters/one.tex'] });
    await settle();
    expect(names(await texFiles.all())).toEqual(['chapters/one.tex', 'paper/main.tex']);

    await ctx.platform.fs.remove(ctx.abs('chapters'), { recursive: true });
    ctx.platform.events.emit('filesChanged', { paths: ['chapters'] });
    await settle();
    expect(names(await texFiles.all())).toEqual(['paper/main.tex']);
  });

  it('a renamed folder is seen as one delete and one create', async () => {
    const ctx = latexWorkspace({ 'old/a.tex': 'x' });
    const texFiles = ctx.workspace.get(TexFilesKey);
    expect(names(await texFiles.all())).toEqual(['old/a.tex']);
    await ctx.platform.fs.rename(ctx.abs('old'), ctx.abs('new'));
    ctx.platform.events.emit('filesChanged', { paths: ['old', 'new'] });
    await settle();
    expect(names(await texFiles.all())).toEqual(['new/a.tex']);
  });

  it('skips a symlinked folder and an extension in capitals counts', async () => {
    const ctx = latexWorkspace({ 'real/a.tex': 'x', 'UP.TEX': 'x' });
    ctx.platform.fs.symlink(ctx.abs('real'), ctx.abs('link'));
    const texFiles = ctx.workspace.get(TexFilesKey);
    expect(names(await texFiles.all())).toEqual(['UP.TEX', 'real/a.tex']);
  });

  it('walk order is depth first by name', async () => {
    const ctx = latexWorkspace({ 'b.tex': '', 'a/z.tex': '', 'a/b.tex': '', 'c.tex': '' });
    expect(names(await ctx.workspace.get(TexFilesKey).all())).toEqual([
      'a/b.tex',
      'a/z.tex',
      'b.tex',
      'c.tex',
    ]);
  });

  it('concurrent callers share one walk', async () => {
    const ctx = latexWorkspace({ 'a.tex': '' });
    const texFiles = ctx.workspace.get(TexFilesKey);
    await Promise.all([texFiles.all(), texFiles.all(), texFiles.all()]);
    expect(texFiles.walkCount).toBe(1);
  });

  it('an invalidation during a walk is not lost', async () => {
    const ctx = latexWorkspace({ 'a.tex': '' });
    const texFiles = ctx.workspace.get(TexFilesKey);
    const first = texFiles.all();
    texFiles.invalidate();
    await first;
    await texFiles.all();
    expect(texFiles.walkCount).toBe(2);
  });

  it('a very large burst of paths invalidates without checking each', async () => {
    const ctx = latexWorkspace({ 'a.tex': '' });
    const texFiles = ctx.workspace.get(TexFilesKey);
    await texFiles.all();
    const stamp = texFiles.structureStamp();
    ctx.platform.events.emit('filesChanged', {
      paths: Array.from({ length: 600 }, (_, i) => `x/${i}.txt`),
    });
    await settle();
    expect(texFiles.structureStamp()).toBe(stamp + 1);
  });

  it('a project with no tex file is empty and a missing folder does not throw', async () => {
    const ctx = latexWorkspace();
    expect(await ctx.workspace.get(TexFilesKey).all()).toEqual([]);
  });
});

/** Let the asynchronous change check finish. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
