import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WITH_LIBRARY, WITHOUT_LIBRARY } from './arrowSamples';

function hasTex(): boolean {
  try {
    execFileSync('pdflatex', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!hasTex())('what TeX itself needs for the arrow samples', () => {
  let folder: string;
  beforeAll(() => (folder = mkdtempSync(path.join(tmpdir(), 'acadus-arrows-'))));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  function compiles(body: string, libraries = ''): boolean {
    writeFileSync(
      path.join(folder, 'arrow.tex'),
      `\\documentclass[tikz]{standalone}\n${libraries}\n\\begin{document}\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}\\end{document}\n`,
    );
    try {
      execFileSync(
        'pdflatex',
        ['-no-shell-escape', '-halt-on-error', '-interaction=batchmode', 'arrow.tex'],
        { cwd: folder, stdio: 'ignore', timeout: 30_000 },
      );
      return true;
    } catch {
      return false;
    }
  }

  it.each(WITHOUT_LIBRARY)('compiles without the library: %s', { timeout: 60_000 }, (body) => {
    expect(compiles(body)).toBe(true);
  });

  it.each(WITH_LIBRARY)('fails without and compiles with it: %s', { timeout: 60_000 }, (body) => {
    expect(compiles(body)).toBe(false);
    expect(compiles(body, '\\usetikzlibrary{arrows.meta}')).toBe(true);
  });
});
