// Draws the pictures of the component catalog of the slide editor with a real TeX:
// node scripts/component-previews.mjs. Needs pdflatex, pdfinfo and pdftoppm. Run it after a change in
// packages/slides/src/components.ts and commit the picture and its stamp.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'packages/webview-ui/src/slides/dialogs');
const folder = mkdtempSync(path.join(tmpdir(), 'acadus-components-'));
try {
  const module = path.join(folder, 'components.mjs');
  await build({
    entryPoints: [path.join(root, 'packages/slides/src/components.ts')],
    bundle: true,
    format: 'esm',
    outfile: module,
    logLevel: 'error',
  });
  const { COMPONENTS } = await import(pathToFileURL(module).href);
  const frames = COMPONENTS.map(({ source }) => `\\begin{frame}\n${source}\n\\end{frame}`);
  writeFileSync(
    path.join(folder, 'deck.tex'),
    String.raw`\documentclass[aspectratio=169]{beamer}
\usepackage{tikz,booktabs}
\usetikzlibrary{shapes.geometric}
\setbeamertemplate{navigation symbols}{}
\setbeamertemplate{blocks}[rounded]
\usecolortheme{orchid}
\definecolor{main}{HTML}{2F5D8C}
\setbeamercolor{structure}{fg=main}
\setbeamercolor{block title}{bg=main}
\begin{document}
\section{Why it matters}\section{What we did}\section{What we found}
` + `\\setcounter{section}{2}\n${frames.join('\n')}\n\\end{document}\n`,
  );
  const run = (program, args) => execFileSync(program, args, { cwd: folder, stdio: 'pipe' });
  for (let i = 0; i < 2; i++)
    run('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', 'deck.tex']);
  const pages = Number(/^Pages:\s+(\d+)/m.exec(String(run('pdfinfo', ['deck.pdf'])))?.[1]);
  if (pages !== COMPONENTS.length) throw new Error('A component does not fit on its slide.');
  // One sheet with six slides of 16 by 9 cm in a row.
  const rows = Math.ceil(pages / 6);
  // Small ones are enlarged: the picture shows the middle of the slide around them.
  const slides = COMPONENTS.map(({ source, width, height }, i) => {
    const wide =
      /\\begin\{(columns|block|alertblock|theorem|description)\}|tableofcontents|flushleft/.test(
        source,
      );
    const shown = wide ? 15 : Math.min(15, Math.max(9, width + 0.8, ((height + 0.8) * 16) / 9));
    const [x, y] = [(16 - shown) / 2, (9 - (shown * 9) / 16) / 2];
    // Beamer centers the body a little above the middle of the page.
    const up = Math.min(0.55, y);
    const trim = `trim=${x}cm ${y + up}cm ${x}cm ${y - up}cm,clip`;
    return `\\put(${(i % 6) * 16},${(rows - 1 - Math.floor(i / 6)) * 9}){\\includegraphics[page=${i + 1},${trim},width=16cm,height=9cm]{deck.pdf}}`;
  });
  writeFileSync(
    path.join(folder, 'sheet.tex'),
    `\\documentclass{article}
\\usepackage{graphicx}
\\usepackage[paperwidth=96cm,paperheight=${rows * 9}cm,margin=0cm]{geometry}
\\pagestyle{empty}\\parindent0pt\\topskip0pt\\unitlength1cm
\\begin{document}
\\begin{picture}(96,${rows * 9})
${slides.join('\n')}
\\end{picture}
\\end{document}
`,
  );
  run('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', 'sheet.tex']);
  const size = ['-scale-to-x', String(6 * 360), '-scale-to-y', String(Math.round(rows * 202.5))];
  run('pdftoppm', [
    '-r',
    '60',
    ...size,
    '-f',
    '1',
    '-l',
    '1',
    '-singlefile',
    '-png',
    'sheet.pdf',
    'components',
  ]);
  copyFileSync(path.join(folder, 'components.png'), path.join(out, 'components.png'));
  const stamp = createHash('sha256').update(
    JSON.stringify(COMPONENTS.map((c) => [c.id, c.source])),
  );
  writeFileSync(path.join(out, 'components.stamp'), `${stamp.digest('hex')}\n`);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
