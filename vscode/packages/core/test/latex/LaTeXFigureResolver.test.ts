import { describe, expect, it } from 'vitest';
import { LaTeXFigureResolver as Resolver, resolveRelative } from '../../src/latex';
import { latexWorkspace } from './helpers';

describe('LaTeXFigureResolver (VectorFigureTest, MAN-08)', () => {
  it('testFigureResolverSearchOrder: prefers PDF over PNG for an extension-less path', async () => {
    const ctx = latexWorkspace({ 'figures/loss.pdf': 'pdf', 'figures/loss.png': 'png' });
    expect(await Resolver.resolveGraphicsPath(ctx.platform.fs, '/project', 'figures/loss')).toBe(
      '/project/figures/loss.pdf',
    );
  });

  it('falls through png, jpg, jpeg and eps in that order', async () => {
    for (const [present, expected] of [
      [['png', 'jpg', 'eps'], 'png'],
      [['jpg', 'jpeg', 'eps'], 'jpg'],
      [['jpeg', 'eps'], 'jpeg'],
      [['eps'], 'eps'],
    ] as const) {
      const ctx = latexWorkspace(Object.fromEntries(present.map((ext) => [`f/x.${ext}`, ext])));
      expect(await Resolver.resolveGraphicsPath(ctx.platform.fs, '/project', 'f/x')).toBe(
        `/project/f/x.${expected}`,
      );
    }
  });

  it('testFigureResolverDirectPath', async () => {
    const ctx = latexWorkspace({ 'figures/loss.eps': 'eps' });
    expect(
      await Resolver.resolveGraphicsPath(ctx.platform.fs, '/project', 'figures/loss.eps'),
    ).toBe('/project/figures/loss.eps');
  });

  it('testFigureResolverMissing', async () => {
    const ctx = latexWorkspace();
    expect(
      await Resolver.resolveGraphicsPath(ctx.platform.fs, '/project', 'figures/nonexistent'),
    ).toBeUndefined();
  });

  it('a path with a supported extension that does not exist resolves to nothing, even if another format exists', async () => {
    const ctx = latexWorkspace({ 'figures/loss.png': 'png' });
    expect(
      await Resolver.resolveGraphicsPath(ctx.platform.fs, '/project', 'figures/loss.pdf'),
    ).toBeUndefined();
  });

  it('a folder is not a figure', async () => {
    const ctx = latexWorkspace({ 'figures/loss/readme.txt': 'x' });
    expect(
      await Resolver.resolveGraphicsPath(ctx.platform.fs, '/project', 'figures/loss'),
    ).toBeUndefined();
  });

  it('resolves relative to a base folder, with dot segments and spaces in names', async () => {
    const ctx = latexWorkspace({ 'figures/my plot ü.pdf': 'x' });
    expect(
      await Resolver.resolveGraphicsPath(ctx.platform.fs, '/project/paper', '../figures/my plot ü'),
    ).toBe('/project/figures/my plot ü.pdf');
  });

  it('testSupportedExtensions', () => {
    for (const name of [
      'loss.pdf',
      'diagram.pgf',
      'plot.eps',
      'chart.svg',
      'img.png',
      'a.TIKZ',
      'b.JPG',
    ]) {
      expect(Resolver.isSupportedFigureExtension(name)).toBe(true);
    }
    expect(Resolver.isSupportedFigureExtension('doc.txt')).toBe(false);
    expect(Resolver.isSupportedFigureExtension('noextension')).toBe(false);
  });

  it('testVectorVsRaster', () => {
    for (const name of ['loss.pdf', 'diagram.pgf', 'plot.eps', 'c.svg', 'd.tikz']) {
      expect(Resolver.isVectorFormat(name)).toBe(true);
      expect(Resolver.isRasterFormat(name)).toBe(false);
    }
    for (const name of ['img.png', 'photo.jpg', 'photo.jpeg']) {
      expect(Resolver.isRasterFormat(name)).toBe(true);
      expect(Resolver.isVectorFormat(name)).toBe(false);
    }
  });
});

describe('resolveRelative', () => {
  it('reads dot segments and leading slashes as the IDE does', () => {
    expect(resolveRelative('/a/b', 'c/d')).toBe('/a/b/c/d');
    expect(resolveRelative('/a/b', './c/../d')).toBe('/a/b/d');
    expect(resolveRelative('/a/b', '../c')).toBe('/a/c');
    expect(resolveRelative('/a/b', '/c')).toBe('/a/b/c');
    expect(resolveRelative('/a/b', '')).toBe('/a/b');
    expect(resolveRelative('/a/b', 'x//y')).toBe('/a/b/x/y');
  });

  it('is undefined when `..` leaves the file system root', () => {
    expect(resolveRelative('/a', '../../x')).toBeUndefined();
  });
});
