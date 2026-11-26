// node scripts/compare.mjs [--only <group-or-case-substring>] [--json results/summary.json]
// Materialises cases/, runs Typesafe Config (Java) as the oracle and every adapter on each case, and prints a matrix.
import { mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { cases } from './cases.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : undefined;
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : undefined;
const jar = join(root, 'lib', 'config-1.4.3.jar');
if (!existsSync(jar)) { console.error('run `npm run fetch-typesafe` first'); process.exit(2); }
if (!existsSync(join(root, 'java', 'Dump.class'))) {
  const r = spawnSync('javac', ['-cp', jar, '-d', join(root, 'java'), join(root, 'java', 'Dump.java')], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(2);
}
const { adapters } = await import('./adapters.mjs');
const names = adapters.map((a) => a.name);

// Same environment for the oracle and the adapters.
const env = { PATH: process.env.PATH, HOME: process.env.HOME, ACADUS_SPIKE_ENV: 'hello', ACADUS_SPIKE_EMPTY: '' };

const casesDir = join(root, 'cases');
rmSync(casesDir, { recursive: true, force: true });
const selected = cases.filter((c) => !only || c.name.includes(only) || c.group === only);
for (const c of selected) {
  for (const [file, text] of Object.entries(c.files)) {
    const target = join(casesDir, c.name, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  if (c.typed) writeFileSync(join(casesDir, c.name, 'typed.txt'), c.typed);
}

function runOracle(dir) {
  const r = spawnSync('java', ['-cp', `${jar}:${join(root, 'java')}`, 'Dump', dir], { encoding: 'utf8', env, timeout: 30000 });
  if (r.status !== 0) return { crash: (r.stderr || r.stdout).split('\n')[0] };
  return JSON.parse(r.stdout);
}
function runAdapter(name, dir) {
  const r = spawnSync('node', [join(root, 'scripts', 'run-adapter.mjs'), name, dir], { encoding: 'utf8', env, timeout: 15000, maxBuffer: 64 * 1024 * 1024 });
  if (r.error?.code === 'ETIMEDOUT') return { crash: 'timeout (15 s)' };
  if (r.status !== 0 && !r.stdout) return { crash: `exit ${r.status}: ${(r.stderr || '').split('\n').find((l) => l.trim()) ?? ''}` };
  try { return JSON.parse(r.stdout); } catch { return { crash: `no JSON: ${(r.stderr || r.stdout).slice(0, 80)}` }; }
}

/** Typesafe renders integral doubles like 1.0 as "1.0", which JSON.parse reads as 1; normalise -0 and key order. */
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  if (Object.is(v, -0)) return 0;
  return v;
}
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const stages = (errors) => (errors ?? []).map((e) => e.split(':')[0]).sort().join(',');

function classify(oracle, got) {
  if (got.crash) return { verdict: 'CRASH', detail: got.crash };
  const oFail = oracle.full === null;
  const gFail = got.full === null;
  if (stages(oracle.errors) !== stages(got.errors)) {
    return { verdict: 'ERRORS', detail: `typesafe errors [${stages(oracle.errors)}], got [${stages(got.errors)}]` };
  }
  if (oFail && gFail) return { verdict: 'OK', detail: 'both fail to resolve' };
  if (oFail !== gFail) return { verdict: 'DIFF', detail: oFail ? 'typesafe fails to resolve, parser returns a value' : 'parser fails, typesafe resolves' };
  if (!same(oracle.full, got.full)) return { verdict: 'DIFF', detail: `typesafe ${JSON.stringify(canon(oracle.full)).slice(0, 220)}\n        parser   ${JSON.stringify(canon(got.full)).slice(0, 220)}` };
  if (got.keyRemoved !== oracle.keyRemoved) return { verdict: 'DIFF', detail: 'api-key removal differs' };
  if (oracle.override !== '<unresolved>' && !same(oracle.override, got.override)) return { verdict: 'OVERRIDE', detail: `override view differs: typesafe ${JSON.stringify(canon(oracle.override)).slice(0, 160)} parser ${JSON.stringify(canon(got.override)).slice(0, 160)}` };
  if (Object.keys(oracle.typed ?? {}).length && Object.keys(got.typed ?? {}).length === 0) return { verdict: 'OK', detail: 'values match; no typed accessors' };
  if (!same(oracle.typed, got.typed)) return { verdict: 'TYPED', detail: `typed: typesafe ${JSON.stringify(oracle.typed)} parser ${JSON.stringify(got.typed)}` };
  return { verdict: 'OK', detail: '' };
}

const snapshot = {};
const results = [];
for (const c of selected) {
  const dir = join(casesDir, c.name);
  const oracle = runOracle(dir);
  if (oracle.crash) { console.error(`oracle crashed on ${c.name}: ${oracle.crash}`); continue; }
  snapshot[c.name] = { group: c.group, note: c.note, files: c.files, typed: c.typed, typesafe: { full: oracle.full, override: oracle.override, errors: oracle.errors.map((e) => e.split(':')[0]), keyRemoved: oracle.keyRemoved, typed: oracle.typed } };
  const row = { case: c.name, group: c.group, note: c.note, oracleErrors: oracle.errors, oracleFull: oracle.full, parsers: {} };
  for (const name of names) row.parsers[name] = classify(oracle, runAdapter(name, dir));
  results.push(row);
}

// ---- report -----------------------------------------------------------------------------------------------------
const mark = { OK: '.', DIFF: 'X', ERRORS: 'E', CRASH: 'C', OVERRIDE: 'o', TYPED: 't' };
const w = Math.max(...results.map((r) => r.case.length));
console.log(`\n${'case'.padEnd(w)}  ${names.map((n) => n.slice(0, 7).padEnd(7)).join(' ')}`);
let lastGroup = '';
for (const r of results) {
  if (r.group !== lastGroup) { console.log(`-- ${r.group}`); lastGroup = r.group; }
  console.log(`${r.case.padEnd(w)}  ${names.map((n) => mark[r.parsers[n].verdict].padEnd(7)).join(' ')}`);
}
console.log('\n. same as Typesafe   X value differs   E error behaviour differs   C parser crashed or timed out   o override view differs   t typed accessor differs');
console.log('\nTotals (cases matching Typesafe):');
for (const n of names) {
  const counts = {};
  for (const r of results) counts[r.parsers[n].verdict] = (counts[r.parsers[n].verdict] ?? 0) + 1;
  const ok = counts.OK ?? 0;
  console.log(`  ${n.padEnd(13)} ${String(ok).padStart(3)}/${results.length}   ${Object.entries(counts).filter(([k]) => k !== 'OK').map(([k, v]) => `${k}=${v}`).join(' ')}`);
}
if (process.argv.includes('--snapshot')) {
  const target = join(root, 'snapshots', 'typesafe-1.4.3.json');
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(snapshot, null, 1) + '\n');
  console.log(`\nwrote ${target}`);
}
if (jsonOut) { mkdirSync(dirname(join(root, jsonOut)), { recursive: true }); writeFileSync(join(root, jsonOut), JSON.stringify(results, null, 1)); }
if (process.argv.includes('--details')) {
  for (const r of results) for (const n of names) {
    const p = r.parsers[n];
    if (p.verdict !== 'OK') console.log(`\n[${r.case}] ${n}: ${p.verdict}\n        ${p.detail}`);
  }
}
