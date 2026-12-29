import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { findTikzPictures } from '@acadus/core';
import { describe, expect, it } from 'vitest';
import { serial } from '../../../src/page/serial';
import { DocumentVersions } from '../../../src/page/versions';
import { followPicture, pictureAt, type TextChange } from '../../../src/tikz/follow';
import { tikzCsp, tikzHtml } from '../../../src/tikz/html';
import {
  LIBRARY_NAME,
  loadsTikz,
  missingLibraries,
  preambleInsertion,
} from '../../../src/tikz/libraries';

const picture = (name: string): string =>
  `\\begin{tikzpicture}\n\\node {${name}};\n\\end{tikzpicture}\n`;
const source = `${picture('A')}${picture('B')}`;
const starts = (text: string): number[] => findTikzPictures(text).map((p) => p.from);

function apply(text: string, changes: readonly TextChange[]): string {
  return [...changes]
    .sort((a, b) => b.rangeOffset - a.rangeOffset)
    .reduce(
      (t, c) => t.slice(0, c.rangeOffset) + c.text + t.slice(c.rangeOffset + c.rangeLength),
      text,
    );
}

describe('following a picture', () => {
  const second = { index: 1, anchor: starts(source)[1] as number };
  const follow = (...changes: TextChange[]) =>
    followPicture(second, changes, starts(apply(source, changes)));

  it('stays on it when text above it changes', () => {
    expect(follow({ rangeOffset: 0, rangeLength: 0, text: '% note\n' })).toEqual({
      index: 1,
      anchor: second.anchor + 7,
    });
  });

  it('stays on it when a picture is added above', () => {
    expect(follow({ rangeOffset: 0, rangeLength: 0, text: picture('New') }).index).toBe(2);
  });

  it('stays on it when the picture before it is removed', () => {
    expect(follow({ rangeOffset: 0, rangeLength: second.anchor, text: '' })).toEqual({
      index: 0,
      anchor: 0,
    });
  });

  it('handles several changes at once, in any order', () => {
    const changes = [
      { rangeOffset: 0, rangeLength: 0, text: 'a\n' },
      { rangeOffset: second.anchor, rangeLength: 0, text: 'bb\n' },
    ];
    expect(follow(...changes)).toEqual({ index: 1, anchor: second.anchor + 5 });
    expect(follow(...[...changes].reverse())).toEqual({ index: 1, anchor: second.anchor + 5 });
  });

  it('keeps its place when the whole document is written again', () => {
    expect(follow({ rangeOffset: 0, rangeLength: source.length, text: source }).index).toBe(1);
  });

  it('takes the last picture that is left when its own is removed', () => {
    const change = {
      rangeOffset: second.anchor,
      rangeLength: source.length - second.anchor,
      text: '',
    };
    expect(follow(change)).toEqual({ index: 0, anchor: 0 });
    expect(followPicture(second, [], [])).toEqual({ index: 0, anchor: 0 });
  });

  it('returns to its picture after the \\end is retyped', () => {
    const at = source.lastIndexOf('\\end{tikzpicture}');
    const cut = { rangeOffset: at, rangeLength: 4, text: '' };
    const half = apply(source, [cut]);
    const meanwhile = followPicture(second, [cut], starts(half));
    expect(meanwhile.index).toBe(0);
    const typed = { rangeOffset: at, rangeLength: 0, text: '\\end' };
    expect(followPicture(meanwhile, [typed], starts(apply(half, [typed])))).toEqual(second);
  });

  it('opens the picture at the caret, else the next one', () => {
    const pictures = findTikzPictures(`text\n${source}after\n`);
    expect(pictureAt(pictures, 0)).toBe(0);
    expect(pictureAt(pictures, pictures[1]!.from + 3)).toBe(1);
    expect(pictureAt(pictures, 10_000)).toBe(1);
    expect(pictureAt([], 3)).toBe(0);
  });

  it('counts versions upwards, also when the text returns to an earlier one', () => {
    const versions = new DocumentVersions();
    expect(versions.of('a', 'x')).toBe(1);
    expect(versions.of('a', 'x')).toBe(1);
    expect(versions.of('a', 'y')).toBe(2);
    expect(versions.of('a', 'x')).toBe(3);
    expect(versions.of('b', 'x')).toBe(1);
  });
});

describe('edits and undo', () => {
  it('take turns, so an undo does not overtake the edit before it', async () => {
    const turn = serial();
    const done: string[] = [];
    const edit = turn(
      () => new Promise<void>((resolve) => setTimeout(() => resolve(void done.push('edit')), 5)),
    );
    const failed = turn(() => Promise.reject(new Error('no')));
    const undo = turn(() => Promise.resolve(void done.push('undo')));
    await expect(failed).rejects.toThrow('no');
    await Promise.all([edit, undo]);
    expect(done).toEqual(['edit', 'undo']);
  });
});

describe('the libraries of a preamble', () => {
  it('asks only for those that are not loaded', () => {
    const preamble = '\\usetikzlibrary{fit, calc}\n% \\usetikzlibrary{shadows}\n';
    expect(missingLibraries(preamble, ['calc', 'shadows', 'shadows'])).toEqual(['shadows']);
  });

  it('refuses a name that is more than a name', () => {
    expect(LIBRARY_NAME.test('arrows.meta')).toBe(true);
    for (const bad of ['', 'a}\\input{x', 'a b', 'a,b', '../x'])
      expect(LIBRARY_NAME.test(bad)).toBe(false);
  });

  it('writes before the start of the document, else before the first picture', () => {
    const at = (text: string) => preambleInsertion(text, 'X').offset;
    expect(at('\\documentclass{article}\n\\begin{document}\n')).toBe(24);
    expect(at(`intro\n${source}`)).toBe(6);
    expect(at('')).toBe(0);
  });

  it('knows whether TikZ is loaded', () => {
    for (const yes of [
      '\\usepackage{tikz}',
      '\\usepackage[x]{graphicx, pgfplots}',
      '\\documentclass[tikz,border=2pt]{standalone}',
    ])
      expect(loadsTikz(yes)).toBe(true);
    expect(loadsTikz('\\usepackage{graphicx}\n% \\usepackage{tikz}')).toBe(false);
  });
});

describe('the page', () => {
  const html = tikzHtml({
    cspSource: 'https://assets.example',
    assetBase: 'https://assets.example/tikz',
    nonce: 'abc',
    title: '<a>.tikz',
    state: { uri: 'file:///</script><script>alert(1)', figureIndex: 2 },
  });

  it('allows no eval and no inline script or style without the nonce', () => {
    const csp = tikzCsp('https://assets.example', 'abc');
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'nonce-abc' 'wasm-unsafe-eval';");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).not.toMatch(/\*|http:/);
  });

  it('keeps a file name from ending the script or the title', () => {
    expect(html).toContain('<title>&#60;a&#62;.tikz</title>');
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    expect(html).toContain(
      '<script type="module" nonce="abc" src="https://assets.example/tikz/editor.js">',
    );
  });
});

describe('the engine stays out of the extension bundle', () => {
  it('is imported by the host for its types only', async () => {
    const folder = path.resolve(__dirname, '../../../src');
    const files = (await readdir(folder, { recursive: true })).filter((f) => f.endsWith('.ts'));
    for (const file of files) {
      const text = await readFile(path.join(folder, file), 'utf8');
      expect(text, file).not.toMatch(/^import (?!type )[^;]*'@acadus\/tikz-engine/m);
      expect(text, file).not.toMatch(/import\(\s*'@acadus\/tikz-engine/);
    }
  });
});
