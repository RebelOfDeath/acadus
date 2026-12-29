/** Runs the TeX programs of this machine for integration tests, in a folder that is removed afterwards. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  type Deck,
  markSource,
  type MarkOptions,
  type Measurements,
  parseDeck,
  parseMarks,
} from '../src';

export const hasProgram = (name: string, option = '--version'): boolean =>
  spawnSync(name, [option], { stdio: 'ignore' }).error === undefined;

export const hasFile = (name: string): boolean =>
  hasProgram('kpsewhich') && spawnSync('kpsewhich', [name]).status === 0;

export const readFixture = (name: string): string =>
  readFileSync(new URL(`fixtures/${name}.tex`, import.meta.url), 'utf8');

/** The fixture as a document that compiles, with another theme and page. */
export function deckOf(name: string, theme: string, ratio: string): string {
  return readFixture(name)
    .replace(/\\usetheme\{[^}]*\}/, `\\usetheme${theme}`)
    .replace(/aspectratio=\d+/, `aspectratio=${ratio}`)
    .replace(/\n {2}\\mystery\{unknown\}\[args\]\n/, '\n')
    .replace(/\\(begin|end)\{unknownenv\}/g, '\\$1{itemize}');
}

export interface Page {
  width: number;
  height: number;
  /** One byte per pixel, 255 is white. */
  pixels: Uint8Array;
}

export class Workdir {
  readonly folder = mkdtempSync(path.join(tmpdir(), 'acadus-slides-'));

  dispose(): void {
    rmSync(this.folder, { recursive: true, force: true });
  }

  /** Compiles a source. Throws what TeX says when it has an error. */
  compile(engine: string, name: string, source: string, runs = 1): void {
    writeFileSync(path.join(this.folder, `${name}.tex`), source);
    for (let i = 0; i < runs; i++) {
      const run = spawnSync(
        engine,
        ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', `${name}.tex`],
        { cwd: this.folder, encoding: 'utf8', timeout: 120_000 },
      );
      if (run.status !== 0) throw new Error(`${engine}: ${run.stdout.slice(-1500)}`);
    }
  }

  measure(
    engine: string,
    name: string,
    source: string,
    options: MarkOptions = {},
    runs = 1,
  ): { deck: Deck; measurements: Measurements } {
    const deck = parseDeck(source);
    const { preamble, body } = markSource(source, deck, options);
    this.compile(engine, name, preamble + body, runs);
    const marks = readFileSync(path.join(this.folder, `${name}.marks`), 'utf8');
    return { deck, measurements: parseMarks(marks, deck) };
  }

  /** The pages of a PDF in gray, and what the program complains about. */
  pages(name: string, dpi = 60): { pages: Page[]; complaints: string } {
    for (const file of readdirSync(this.folder)) {
      if (file.startsWith(`${name}-page`)) rmSync(path.join(this.folder, file));
    }
    const run = spawnSync('pdftoppm', ['-gray', '-r', String(dpi), `${name}.pdf`, `${name}-page`], {
      cwd: this.folder,
      encoding: 'utf8',
    });
    const pages = readdirSync(this.folder)
      .filter((file) => file.startsWith(`${name}-page`))
      .sort()
      .map((file) => readPgm(readFileSync(path.join(this.folder, file))));
    return { pages, complaints: run.stderr };
  }
}

function readPgm(data: Uint8Array): Page {
  const head = /^P5\s+(\d+)\s+(\d+)\s+\d+\s/.exec(
    Buffer.from(data.subarray(0, 40)).toString('latin1'),
  );
  if (!head) throw new Error('This is not a gray picture.');
  return { width: Number(head[1]), height: Number(head[2]), pixels: data.subarray(head[0].length) };
}
