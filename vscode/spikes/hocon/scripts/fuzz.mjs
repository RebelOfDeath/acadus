// Differential fuzzing: random HOCON documents over a small reference, Typesafe Config vs one adapter.
// node scripts/fuzz.mjs [adapter=o3co] [count=1500] [seed=1]
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { adapters } from './adapters.mjs';

process.env.ACADUS_SPIKE_ENV = 'hello'; process.env.ACADUS_SPIKE_EMPTY = '';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [adapterName = 'o3co', countArg = '1500', seedArg = '1'] = process.argv.slice(2);
const count = Number(countArg);
let state = Number(seedArg) >>> 0 || 1;
const rnd = () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state / 2 ** 32; };
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const chance = (p) => rnd() < p;

const SMALL_REF = `acadus {\n  ai {\n    provider = "http"\n    http { model = "m", temperature = 0.2 }\n  }\n  list = [1, 2]\n}\n`;
const keys = ['a', 'b', 'c', 'a.b', 'a.c', 'b.a', '"q k"', 'x-y', 'a.b.c', 'acadus.ai.provider', 'acadus.list', 'acadus.ai.http.model', '"a.b"', 'k1', 'list'];
const words = ['foo', 'claude-cli', 'a_b', 'x/y', 'v1.2', 'yes', 'true', 'null', 'on', '1e3', '.5', '0x1f', 'cost$', 'a#b', 'a:b', 'a=b', 'http://x', '@at', 'é', '-', '+x', 'a+b', 'a?b', 'a!b'];
const strs = ['""', '"x"', '"a b"', '"q\\"q"', '"t\\tx"', '"\\u00e9"', '"C:\\\\x"', '"${no}"', '"#"', '"//"', '"""tri"""', '"""a\nb"""', '"a" "b"'];
const seps = [' = ', ': ', '=', ' : ', ' '];

function value(depth) {
  const r = rnd();
  if (r < 0.18) return String(Math.floor(rnd() * 100) - 10);
  if (r < 0.26) return pick(['0.5', '1.0', '-2.5', '1e2', '3.14']);
  if (r < 0.32) return pick(['true', 'false', 'null']);
  if (r < 0.50) return pick(strs);
  if (r < 0.62) return pick(words);
  if (r < 0.68) return pick(['foo bar', 'a  b c', '1 2', 'x "y"']);
  if (r < 0.80 && depth < 2) return '[' + Array.from({ length: Math.floor(rnd() * 4) }, () => value(depth + 1)).join(pick([', ', ',', '\n', ' '])) + pick(['', ',']) + ']';
  if (r < 0.88 && depth < 2) return '{ ' + statements(depth + 1, 1 + Math.floor(rnd() * 3), ', ') + ' }';
  if (r < 0.93) return pick(['${a}', '${?a}', '${a.b}', '${acadus.ai.provider}', '${?nope}', '${nope}', '${b}', '${acadus.list}', '${?ACADUS_SPIKE_ENV}']);
  if (r < 0.97) return pick(['${a} "x"', '"x"${b}', '[1] [2]', '${acadus.list} [3]', '{a=1} {b=2}', '${a} ${b}']);
  return pick(['', '}', ']', '"unterminated', '${', '[1,,2]']);
}
function statement(depth) {
  const k = pick(keys);
  const r = rnd();
  const c = chance(0.08) ? pick([' # c', ' // c']) : '';
  if (r < 0.62) return `${k}${pick(seps.slice(0, 4))}${value(depth)}${c}`;
  if (r < 0.78 && depth < 2) return `${k} { ${statements(depth + 1, 1 + Math.floor(rnd() * 3), pick(['\n', ', ']))} }${c}`;
  if (r < 0.86) return `${k} += ${value(depth)}${c}`;
  if (r < 0.90) return `${k}${pick(seps.slice(0, 4))}${value(depth)}\n${k}${pick(seps.slice(0, 4))}${value(depth)}`;
  if (r < 0.93) return `${k}${pick(seps.slice(0, 2))}null`;
  if (r < 0.96) return `# comment\n${k} = ${value(depth)}`;
  return `${k}.${pick(['z', '"w"', 'y-1'])} = ${value(depth)}`;
}
function statements(depth, n, sep) { return Array.from({ length: n }, () => statement(depth)).join(sep); }
function document() {
  const body = statements(0, 1 + Math.floor(rnd() * 6), pick(['\n', '\n', '\n', ',\n']));
  return chance(0.12) ? `{\n${body}\n}\n` : body + '\n';
}

const dir = join(root, 'results', 'fuzz');
rmSync(dir, { recursive: true, force: true });
const docs = [];
for (let i = 0; i < count; i++) {
  const d = join(dir, String(i));
  mkdirSync(d, { recursive: true });
  const text = document();
  docs.push(text);
  writeFileSync(join(d, 'user.conf'), text);
  writeFileSync(join(d, 'reference.conf'), SMALL_REF);
}
const jar = join(root, 'lib', 'config-1.4.3.jar');
const env = { PATH: process.env.PATH, HOME: process.env.HOME, ACADUS_SPIKE_ENV: 'hello', ACADUS_SPIKE_EMPTY: '' };
const java = spawnSync('java', ['-cp', `${jar}:${join(root, 'java')}`, 'Dump', ...docs.map((_, i) => join(dir, String(i)))], { encoding: 'utf8', env, maxBuffer: 1 << 28 });
const oracle = java.stdout.trim().split('\n').map((l) => JSON.parse(l));
const adapter = adapters.find((a) => a.name === adapterName);

const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : Object.is(v, -0) ? 0 : v);
const stage = (e) => (e ?? []).map((x) => x.split(':')[0]).sort().join(',');
const classes = { match: 0, 'values differ': [], 'typesafe rejects, parser accepts': [], 'typesafe accepts, parser rejects': [], 'both reject, different stage': [], 'parser crashed': [] };
for (let i = 0; i < count; i++) {
  const o = oracle[i];
  let g;
  try { g = await adapter.build(join(dir, String(i))); } catch (e) { classes['parser crashed'].push({ i, text: docs[i], detail: String(e.message).slice(0, 100) }); continue; }
  const os = stage(o.errors); const gs = stage(g.errors);
  if (os === gs) {
    if (o.full === null || JSON.stringify(canon(o.full)) === JSON.stringify(canon(g.full))) { classes.match++; continue; }
    classes['values differ'].push({ i, text: docs[i], typesafe: JSON.stringify(canon(o.full)), parser: JSON.stringify(canon(g.full)) });
  } else if (os && !gs) classes['typesafe rejects, parser accepts'].push({ i, text: docs[i], typesafe: o.errors[0].slice(0, 160), parser: JSON.stringify(canon(g.full)).slice(0, 200) });
  else if (!os && gs) classes['typesafe accepts, parser rejects'].push({ i, text: docs[i], typesafe: JSON.stringify(canon(o.full)).slice(0, 200), parser: g.errors[0].slice(0, 160) });
  else classes['both reject, different stage'].push({ i, text: docs[i], typesafe: os, parser: gs });
}
console.log(`adapter ${adapterName}, ${count} random documents, seed ${seedArg}`);
console.log(`  match Typesafe: ${classes.match}`);
for (const [k, v] of Object.entries(classes)) if (k !== 'match') console.log(`  ${k}: ${v.length}`);
const group = (items, key) => { const m = new Map(); for (const e of items) m.set(key(e), (m.get(key(e)) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).slice(0, 8); };
if (process.argv.includes('--causes')) {
  console.log('\ncauses, typesafe rejects and parser accepts:');
  for (const [k, n] of group(classes['typesafe rejects, parser accepts'], (e) => e.typesafe.replace(/^[a-z]+: Parse: \S+: \d+: /, '').replace(/\(if you intended.*$/, '').replace(/'[^']{1,12}'/g, "'X'").slice(0, 90))) console.log(`  ${String(n).padStart(4)}  ${k}`);
  console.log('causes, typesafe accepts and parser rejects:');
  for (const [k, n] of group(classes['typesafe accepts, parser rejects'], (e) => e.parser.replace(/\$\{[^}]*\}/g, '${..}').slice(0, 110))) console.log(`  ${String(n).padStart(4)}  ${k}`);
}
const show = process.argv.includes('--show') ? Number(process.argv[process.argv.indexOf('--show') + 1]) : 0;
if (show) for (const [k, v] of Object.entries(classes)) {
  if (k === 'match' || !v.length) continue;
  console.log(`\n=== ${k} (shortest ${show})`);
  for (const e of [...v].sort((a, b) => a.text.length - b.text.length).slice(0, show)) console.log(JSON.stringify(e.text), '\n   ', JSON.stringify({ ...e, text: undefined, i: undefined }));
}
