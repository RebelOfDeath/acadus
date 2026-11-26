// Runs both backends over a directory of real Python files and lists where they disagree.
// Usage: node --import tsx scripts/corpus.ts <dir>
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { RegexDetector } from '../src/regexDetector.js';
import { TreeSitterDetector } from '../src/treeSitterDetector.js';
import { grammarWasm, runtimeWasm } from '../src/wasmPaths.js';

const root = process.argv[2];
if (!root) throw new Error('pass a directory');
const files: string[] = [];
const walk = (d: string) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    const s = statSync(p);
    if (s.isDirectory()) { if (process.env.ALL || !/^(test|tests|__pycache__|site-packages)$/.test(e)) walk(p); }
    else if (e.endsWith('.py') && s.size < 2_000_000) files.push(p);
  }
};
walk(root);
const ts = await TreeSitterDetector.create({ runtimeWasm, grammarWasm });
const rx = new RegexDetector();
let lines = 0, tsMs = 0, rxMs = 0, agreeFiles = 0, tsTotal = 0, rxTotal = 0;
const diffs: string[] = [];
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  lines += src.split('\n').length;
  let t = performance.now(); const a = ts.detect(src); tsMs += performance.now() - t;
  t = performance.now(); const b = rx.detect(src); rxMs += performance.now() - t;
  tsTotal += a.length; rxTotal += b.length;
  if (JSON.stringify(a) === JSON.stringify(b)) agreeFiles++;
  else {
    const key = (c: { path: string; line: number }) => `${c.line}:${c.path}`;
    const sa = new Set(a.map(key)), sb = new Set(b.map(key));
    for (const c of a) if (!sb.has(key(c))) diffs.push(`${f}:${c.line} only tree-sitter: ${c.path}`);
    for (const c of b) if (!sa.has(key(c))) diffs.push(`${f}:${c.line} only regex: ${c.path}`);
  }
}
console.log(JSON.stringify({ files: files.length, lines, agreeFiles, tsCandidates: tsTotal, regexCandidates: rxTotal, tsTotalMs: +tsMs.toFixed(0), regexTotalMs: +rxMs.toFixed(0), disagreements: diffs.length }, null, 1));
console.log(diffs.slice(0, 20).join('\n'));
