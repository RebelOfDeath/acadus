/// <reference types="node" />
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BLOCKS } from '../../src/tikz/blocks/library';
import { blockPicture, libraryLines } from '../../src/tikz/blocks/preview';

function hasPdflatex(): boolean {
  try {
    execFileSync('pdflatex', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!hasPdflatex())('blocks with real TeX', () => {
  let directory = '';
  beforeAll(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'acadus-blocks-'));
  });
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  it('compiles every block, one page each, in one run', () => {
    const libraries = BLOCKS.flatMap((block) => block.libraries);
    const document = [
      '\\documentclass[border=2pt,multi=tikzpicture]{standalone}',
      '\\usepackage{tikz}',
      libraryLines(libraries),
      '\\begin{document}',
      ...BLOCKS.map(blockPicture),
      '\\end{document}',
    ].join('\n');
    writeFileSync(path.join(directory, 'blocks.tex'), document);
    execFileSync(
      'pdflatex',
      ['-no-shell-escape', '-interaction=nonstopmode', '-halt-on-error', 'blocks.tex'],
      { cwd: directory, stdio: 'pipe', timeout: 120_000 },
    );
    const log = readFileSync(path.join(directory, 'blocks.log'), 'utf8');
    expect(log).not.toMatch(/^! /m);
    expect(log).toMatch(new RegExp(`Output written on blocks.pdf \\(${BLOCKS.length} pages`));
    expect(log).not.toMatch(/Missing character|Overfull/);
  });

  it('compiles each block with only the libraries it names', () => {
    // One run per distinct set of libraries, so a missing name shows up.
    const groups = new Map<string, (typeof BLOCKS)[number][]>();
    for (const block of BLOCKS) {
      const key = [...block.libraries].sort().join(',');
      groups.set(key, [...(groups.get(key) ?? []), block]);
    }
    let run = 0;
    for (const members of groups.values()) {
      const name = `set${run++}`;
      writeFileSync(
        path.join(directory, `${name}.tex`),
        [
          '\\documentclass[border=2pt,multi=tikzpicture]{standalone}',
          '\\usepackage{tikz}',
          libraryLines(members[0]!.libraries),
          '\\begin{document}',
          ...members.map(blockPicture),
          '\\end{document}',
        ].join('\n'),
      );
      expect(
        () =>
          execFileSync(
            'pdflatex',
            ['-no-shell-escape', '-interaction=batchmode', '-halt-on-error', `${name}.tex`],
            { cwd: directory, stdio: 'pipe', timeout: 120_000 },
          ),
        members.map((block) => block.id).join(' '),
      ).not.toThrow();
    }
  });
});
