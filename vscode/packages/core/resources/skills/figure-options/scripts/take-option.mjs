#!/usr/bin/env node
/**
 * Copies one picture of a file of figure options into a file of its own, with the styles that it uses in its options and
 * the colors that it uses defined before it, so that the paper needs none of them.
 *
 *   node take-option.mjs --options .acadus/figure-options/overview/options.tex --option B --to figures/overview.tikz
 *
 * Prints one JSON line with the TikZ libraries the paper must load. Refuses to replace a file. Standard library only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const NEEDS = [
  ['arrows.meta', /Latex\[|Stealth\[/],
  ['positioning', /\b(above|below|left|right)( left| right)?=[^,\]]*\bof\b/],
  ['calc', /\(\$/],
  ['shapes.geometric', /\b(trapezium|cylinder|diamond|regular polygon|ellipse)\b/],
  ['shapes.arrows', /\bsingle arrow\b/],
  ['decorations.pathreplacing', /decoration=\{brace/],
];

/** Which styles the text names as an option of their own. */
const used = (text, styles) =>
  [...styles.keys()].filter((name) => new RegExp(`[\\[,{]\\s*${name}\\s*(?=[,\\]}])`).test(text));

export function takeOption(document, letter) {
  const at = document.indexOf(`% Option ${letter}\n`);
  if (at < 0) throw new Error(`There is no option ${letter}.`);
  const from = document.indexOf('\\begin{tikzpicture}', at);
  const end = '\\end{tikzpicture}';
  const to = document.indexOf(end, from);
  const next = document.indexOf('% Option ', at + 1);
  if (from < 0 || to < 0 || (next >= 0 && from > next)) {
    throw new Error(`Option ${letter} has no tikzpicture.`);
  }
  const picture = document.slice(from, to + end.length);
  const styles = new Map(
    [...document.matchAll(/^ {2}([a-z]+)\/\.style=\{(.*)\},$/gm)].map((m) => [m[1], m[2]]),
  );
  // A style may name another one.
  const wanted = new Set(used(picture, styles));
  for (const name of wanted) for (const inner of used(`[${styles.get(name)}]`, styles)) wanted.add(inner);
  const definitions = [...styles].filter(([name]) => wanted.has(name));
  const lines = definitions.map(([name, value]) => `  ${name}/.style={${value}},`).join('\n');
  const body = picture.slice('\\begin{tikzpicture}'.length);
  const own = /^\s*\[/.exec(body);
  const rest = own ? body.slice(own[0].length) : `]${body}`;
  const drawing =
    lines === '' ? picture : `\\begin{tikzpicture}[\n${lines}\n${own ? rest.trimStart() : rest}`;
  const colors = [...document.slice(0, at).matchAll(/^\\definecolor\{([^}]+)\}\{[^}]*\}\{[^}]*\}/gm)]
    .filter(([, name]) => new RegExp(`(?<![\\w-])${name.replace(/\W/g, '\\$&')}(?![\\w-])`).test(drawing))
    .map(([definition]) => `${definition}\n`);
  const text = `${colors.join('')}${drawing}\n`;
  return {
    text,
    libraries: NEEDS.filter(([, pattern]) => pattern.test(text)).map(([name]) => name),
  };
}

try {
  const { values } = parseArgs({
    options: { options: { type: 'string' }, option: { type: 'string' }, to: { type: 'string' } },
  });
  if (!values.options || !values.option || !values.to) {
    throw new Error('Usage: take-option.mjs --options <options.tex> --option <letter> --to <file>');
  }
  if (existsSync(values.to)) throw new Error(`${values.to} exists. Choose another name.`);
  const { text, libraries } = takeOption(
    readFileSync(values.options, 'utf8'),
    values.option.toUpperCase(),
  );
  mkdirSync(path.dirname(values.to), { recursive: true });
  writeFileSync(values.to, text, { flag: 'wx' });
  console.log(JSON.stringify({ status: 'success', file: values.to, libraries }));
} catch (error) {
  console.log(JSON.stringify({ status: 'failure', reason: error.message }));
  process.exitCode = 1;
}
