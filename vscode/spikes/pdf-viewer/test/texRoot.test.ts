import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pdfFor, pdfLooksComplete, resolveRoot } from '../src/texRoot';

async function project(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'root test-'));
  for (const [name, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), body);
  }
  return dir;
}

describe('resolveRoot', () => {
  it('uses the file itself when it has a documentclass', async () => {
    const dir = await project({ 'main.tex': '\\documentclass{article}' });
    expect(await resolveRoot(path.join(dir, 'main.tex'))).toBe(path.join(dir, 'main.tex'));
  });
  it('follows a % !TEX root comment, also with CRLF', async () => {
    const dir = await project({ 'main.tex': '\\documentclass{article}', 'chapters/a.tex': '% !TEX root = ../main.tex\r\ntext' });
    expect(await resolveRoot(path.join(dir, 'chapters/a.tex'))).toBe(path.join(dir, 'main.tex'));
  });
  it('ignores a magic comment that points nowhere', async () => {
    const dir = await project({ 'a.tex': '% !TEX root = gone.tex\nx' });
    expect(await resolveRoot(path.join(dir, 'a.tex'))).toBeNull();
  });
  it('finds the root whose input closure contains the file', async () => {
    const dir = await project({ 'main.tex': '\\documentclass{book}\n\\input{chapters/a}', 'chapters/a.tex': 'x', 'other.tex': '\\documentclass{article}' });
    expect(await resolveRoot(path.join(dir, 'chapters/a.tex'))).toBe(path.join(dir, 'main.tex'));
  });
  it('returns null for an orphan file', async () => {
    const dir = await project({ 'a.tex': 'x' });
    expect(await resolveRoot(path.join(dir, 'a.tex'))).toBeNull();
  });
});

describe('pdfFor', () => {
  it('replaces the extension, keeping spaces and unicode', () => {
    expect(pdfFor('/a b/Pàper.tex')).toBe('/a b/Pàper.pdf');
  });
});

describe('pdfLooksComplete', () => {
  it('detects the trailer', async () => {
    const dir = await project({ 'ok.pdf': '%PDF-1.5\n' + 'x'.repeat(200) + '\nstartxref\n0\n%%EOF\n', 'cut.pdf': '%PDF-1.5\n' + 'x'.repeat(5000), 'tiny.pdf': '%%EOF' });
    expect(await pdfLooksComplete(path.join(dir, 'ok.pdf'))).toBe(true);
    expect(await pdfLooksComplete(path.join(dir, 'cut.pdf'))).toBe(false);
    expect(await pdfLooksComplete(path.join(dir, 'tiny.pdf'))).toBe(false);
    expect(await pdfLooksComplete(path.join(dir, 'missing.pdf'))).toBe(false);
  });
});
