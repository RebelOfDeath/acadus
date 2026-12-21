import { describe, expect, it } from 'vitest';
import { InMemoryFileSystem } from '@acadus/core/testing';
import {
  hasDocumentClass,
  includeClosure,
  pickRootDocument,
  resolveRoot,
  stripComments,
} from '../../../src/pdf/texRoot';

const doc = '\\documentclass{article}\n\\begin{document}\n\\input{chapters/a}\n\\end{document}\n';

describe('resolveRoot', () => {
  it('uses a file that has \\documentclass as its own root', async () => {
    const fs = new InMemoryFileSystem({ '/p/main.tex': doc });
    expect(await resolveRoot(fs, '/p/main.tex')).toBe('/p/main.tex');
  });

  it('follows a % !TEX root comment, with spaces around it and CRLF line endings', async () => {
    const fs = new InMemoryFileSystem({
      '/p/main.tex': doc,
      '/p/chapters/a.tex': '% !TEX root = ../main.tex\r\nText\r\n',
    });
    expect(await resolveRoot(fs, '/p/chapters/a.tex')).toBe('/p/main.tex');
  });

  it('ignores a magic comment that points to a missing file and searches for a root that includes the file', async () => {
    const fs = new InMemoryFileSystem({
      '/p/main.tex': doc,
      '/p/chapters/a.tex': '% !TEX root = ../gone.tex\nText\n',
    });
    expect(await resolveRoot(fs, '/p/chapters/a.tex')).toBe('/p/main.tex');
  });

  it('finds the root in the parent folder by its \\input', async () => {
    const fs = new InMemoryFileSystem({
      '/p/main.tex': doc,
      '/p/chapters/a.tex': 'Text\n',
      '/p/chapters/b.tex': 'Other\n',
    });
    expect(await resolveRoot(fs, '/p/chapters/a.tex')).toBe('/p/main.tex');
    expect(await resolveRoot(fs, '/p/chapters/b.tex')).toBeUndefined();
  });

  it('does not take a commented-out \\input or \\documentclass', async () => {
    const fs = new InMemoryFileSystem({
      '/p/main.tex': '\\documentclass{article}\n% \\input{chapters/a}\n',
      '/p/chapters/a.tex': '% \\documentclass{x}\nText\n',
    });
    expect(await resolveRoot(fs, '/p/chapters/a.tex')).toBeUndefined();
  });

  it('falls back to the configured root document', async () => {
    const fs = new InMemoryFileSystem({
      '/p/main.tex': '\\documentclass{article}\n',
      '/p/loose.tex': 'Text\n',
    });
    expect(await resolveRoot(fs, '/p/loose.tex', undefined, '/p/main.tex')).toBe('/p/main.tex');
    expect(await resolveRoot(fs, '/p/loose.tex', undefined, '/p/missing.tex')).toBeUndefined();
  });

  it('works for paths with spaces and non-ASCII characters', async () => {
    const fs = new InMemoryFileSystem({
      '/p/Mein Papier/Haupt.tex': doc,
      '/p/Mein Papier/chapters/ä.tex': '% !TEX root = ../Haupt.tex\n',
    });
    expect(await resolveRoot(fs, '/p/Mein Papier/chapters/ä.tex')).toBe('/p/Mein Papier/Haupt.tex');
  });

  it('prefers editor text over the file on disk', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'no class here' });
    expect(await resolveRoot(fs, '/p/a.tex', '\\documentclass{article}')).toBe('/p/a.tex');
  });

  it('answers undefined for a missing file with no text', async () => {
    expect(await resolveRoot(new InMemoryFileSystem(), '/p/none.tex')).toBeUndefined();
  });
});

describe('stripComments and hasDocumentClass', () => {
  it('keeps an escaped percent and drops the rest of a comment line', () => {
    expect(stripComments('50\\% sure % remark\nnext')).toBe('50\\% sure \nnext');
    expect(hasDocumentClass('% \\documentclass{a}')).toBe(false);
    expect(hasDocumentClass('\\documentclass[12pt]{a}')).toBe(true);
  });
});

describe('includeClosure', () => {
  it('lists the root and what it includes, recursively, in order, skipping missing files', async () => {
    const fs = new InMemoryFileSystem({
      '/p/main.tex': '\\input{a}\n\\include{b/c}\n\\input{gone}\n',
      '/p/a.tex': '\\input{d.tex}\n',
      '/p/d.tex': 'leaf',
      '/p/b/c.tex': 'leaf',
    });
    expect(await includeClosure(fs, '/p/main.tex')).toEqual([
      '/p/main.tex',
      '/p/a.tex',
      '/p/d.tex',
      '/p/b/c.tex',
    ]);
  });

  it('survives an include cycle and a very deep chain', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': '\\input{b}', '/p/b.tex': '\\input{a}' });
    expect(await includeClosure(fs, '/p/a.tex')).toEqual(['/p/a.tex', '/p/b.tex']);
    const chain: Record<string, string> = {};
    for (let i = 0; i < 40; i++) chain[`/q/f${i}.tex`] = `\\input{f${i + 1}}`;
    expect(
      (await includeClosure(new InMemoryFileSystem(chain), '/q/f0.tex')).length,
    ).toBeLessThanOrEqual(22);
  });

  it('ignores commented includes', async () => {
    const fs = new InMemoryFileSystem({
      '/p/main.tex': '% \\input{a}\n\\input{b}',
      '/p/a.tex': 'x',
      '/p/b.tex': 'y',
    });
    expect(await includeClosure(fs, '/p/main.tex')).toEqual(['/p/main.tex', '/p/b.tex']);
  });
});

describe('pickRootDocument', () => {
  it('prefers main.tex, then the shallowest root, and skips files without \\documentclass', () => {
    const files = [
      { path: '/p/paper/sections/intro.tex', text: 'Text' },
      { path: '/p/paper/extra/notes.tex', text: doc },
      { path: '/p/paper/paper.tex', text: doc },
    ];
    expect(pickRootDocument(files)).toBe('/p/paper/paper.tex');
    expect(pickRootDocument([...files, { path: '/p/paper/deep/main.tex', text: doc }])).toBe(
      '/p/paper/deep/main.tex',
    );
    expect(pickRootDocument([{ path: '/p/a.tex', text: '% \\documentclass{article}' }])).toBe(
      undefined,
    );
  });
});
