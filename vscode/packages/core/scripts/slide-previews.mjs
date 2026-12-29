// Draws preview.png of each built-in slide template from its main.tex. Needs pdflatex and pdftocairo.
// Run: node packages/core/scripts/slide-previews.mjs  (after a change to a template)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const resources = path.resolve(import.meta.dirname, '..', 'resources');
const templates = path.join(resources, 'slide-templates');
/** The slide with a title, two columns and a block shows most of a theme. */
const SHOWN = 'Main idea';

for (const id of readdirSync(templates)) {
  const dir = mkdtempSync(path.join(tmpdir(), 'acadus-preview-'));
  try {
    const argv = [`-output-directory=${dir}`, '-interaction=nonstopmode', '-halt-on-error'];
    const env = {
      ...process.env,
      TEXINPUTS: `${path.join(resources, 'latex')}${path.delimiter}`,
      SOURCE_DATE_EPOCH: '1767225600',
      FORCE_SOURCE_DATE: '1',
    };
    for (let run = 0; run < 2; run++) {
      execFileSync('pdflatex', [...argv, 'main.tex'], { cwd: path.join(templates, id), env });
    }
    const pdf = path.join(dir, 'main.pdf');
    const pages = execFileSync('pdftotext', [pdf, '-'], { encoding: 'utf8' }).split('\f');
    const page = String(pages.findIndex((text) => text.includes(SHOWN)) + 1);
    const size = ['-scale-to-x', '480', '-scale-to-y', '270'];
    const out = path.join(templates, id, 'preview');
    execFileSync('pdftocairo', ['-png', '-singlefile', '-f', page, '-l', page, ...size, pdf, out]);
    console.log(`${id}: page ${page}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
