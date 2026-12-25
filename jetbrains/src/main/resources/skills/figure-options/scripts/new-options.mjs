#!/usr/bin/env node
/**
 * Starts a file of figure options: one LaTeX document with the paper's preamble and one tikzpicture per option, so
 * that the options can be edited one by one and compiled to one comparison PDF at their printed size.
 *
 *   node new-options.mjs --paper paper/main.tex --out .acadus/figure-options/overview figure-stages figure-loop
 *
 * Each name is a starter from ../starters, or `blank` for an empty picture. `--palette` picks the colours from ../styles.
 * Every style of the block library is defined in the document, so the statements of any file in ../components can be
 * pasted into a picture. Prints one JSON line. Writes <out>/options.tex and refuses to replace one. Standard library only.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const STARTERS = path.join(SKILL, 'starters');
const STYLES = path.join(SKILL, 'styles');
/** What the components and their styles need, and `positioning` for placing nodes. */
const LIBRARIES = [
  ...['arrows.meta', 'calc', 'decorations.pathreplacing', 'positioning'],
  ...['shapes.arrows', 'shapes.geometric'],
];
const PALETTE = 'blue-peach-sage';
const BLANK = '\\begin{tikzpicture}\n\\end{tikzpicture}\n';

const names = (folder, extension) =>
  readdirSync(folder)
    .filter((name) => name.endsWith(extension))
    .map((name) => name.slice(0, -extension.length))
    .sort();
export const starterNames = () => names(STARTERS, '.tikz');

function paletteStyles(name) {
  const known = names(STYLES, '.tex');
  if (!known.includes(name)) {
    throw new Error(`There is no palette ${name}. Choose from ${known.join(', ')}.`);
  }
  return readFileSync(path.join(STYLES, `${name}.tex`), 'utf8').trimEnd();
}

function starter(name) {
  if (name === 'blank') return { title: 'Untitled', picture: BLANK };
  if (!starterNames().includes(name)) {
    throw new Error(`There is no starter ${name}. Choose from ${starterNames().join(', ')} or blank.`);
  }
  const text = readFileSync(path.join(STARTERS, `${name}.tikz`), 'utf8');
  return {
    title: /^% name: (.*)$/m.exec(text)?.[1] ?? name,
    picture: text.slice(text.indexOf('\\begin{tikzpicture}')),
  };
}

/** The text before `\begin{document}`, which a comment does not start. */
export function preambleOf(source) {
  const match = /^((?:[^%\n\\]|\\.)*?)\\begin\s*\{document\}/m.exec(source);
  if (!match) throw new Error('The paper has no \\begin{document}. Pass its root document.');
  return source.slice(0, match.index + match[1].length).trimEnd();
}

export function optionsDocument(paperSource, paperFolder, starters, palette = PALETTE) {
  const chosen = starters.map(starter);
  const preamble = preambleOf(paperSource);
  const options = chosen.map(
    ({ title, picture }, at) =>
      `% Option ${String.fromCharCode(65 + at)}\n` +
      `\\noindent\\begin{minipage}{\\textwidth}\n` +
      `\\textbf{${String.fromCharCode(65 + at)}. ${title}}\\par\\medskip\n` +
      `\\centering\n${picture}\\end{minipage}\\par\\vspace{1cm}\n`,
  );
  return [
    '% Figure options, made by the figure-options skill of Acadus. The paper does not read this file.',
    '% The next line lets TeX find the files of the paper from here.',
    `\\makeatletter\\def\\input@path{{${paperFolder}/}}\\makeatother`,
    preamble,
    '\\usepackage{tikz}',
    `\\usetikzlibrary{${LIBRARIES.join(', ')}}`,
    paletteStyles(palette),
    '\\begin{document}',
    '\\onecolumn\\pagestyle{empty}\\thispagestyle{empty}',
    '% No line numbers for reviewers, which the classes print with eso-pic or lineno.',
    '\\ifdefined\\ClearShipoutPicture\\ClearShipoutPicture\\fi',
    '\\ifdefined\\nolinenumbers\\nolinenumbers\\fi',
    '% The ICML class stops at the end of a document without its author notice. Other classes ignore this line.',
    '\\csname icml@noticeprintedtrue\\endcsname',
    '',
    options.join('\n'),
    '\\end{document}',
    '',
  ].join('\n');
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      paper: { type: 'string' },
      out: { type: 'string' },
      palette: { type: 'string', default: PALETTE },
    },
  });
  if (!values.paper || !values.out || positionals.length === 0) {
    throw new Error(
      `Usage: new-options.mjs --paper <root .tex> --out <folder> [--palette <name>] <starter>... with starters ${starterNames().join(', ')} or blank.`,
    );
  }
  if (positionals.length > 6) throw new Error('At most 6 options fit a comparison.');
  const file = path.join(values.out, 'options.tex');
  if (existsSync(file)) throw new Error(`${file} exists. Use another folder, or edit that file.`);
  const source = readFileSync(values.paper, 'utf8');
  // Checked before anything is written.
  optionsDocument(source, '.', positionals, values.palette);
  mkdirSync(values.out, { recursive: true });
  const folder = path
    .relative(realpathSync(values.out), realpathSync(path.dirname(values.paper)))
    .split(path.sep)
    .join('/');
  writeFileSync(file, optionsDocument(source, folder || '.', positionals, values.palette), { flag: 'wx' });
  console.log(JSON.stringify({ status: 'success', file, options: positionals }));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.log(JSON.stringify({ status: 'failure', reason: error.message }));
    process.exitCode = 1;
  }
}
