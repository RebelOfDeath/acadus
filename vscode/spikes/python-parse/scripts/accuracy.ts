import { CASES } from '../test/cases.js';
import { NaiveRegexDetector } from '../src/naiveRegexDetector.js';
import { RegexDetector } from '../src/regexDetector.js';
import { TreeSitterDetector } from '../src/treeSitterDetector.js';
import { grammarWasm, runtimeWasm } from '../src/wasmPaths.js';
import type { Detector } from '../src/rules.js';

const detectors: Detector[] = [
  await TreeSitterDetector.create({ runtimeWasm, grammarWasm }),
  new RegexDetector(),
  new NaiveRegexDetector(),
];
const verbose = process.argv.includes('-v');
for (const d of detectors) {
  const failed: string[] = [];
  for (const c of CASES) {
    let got: unknown;
    try { got = d.detect(c.source); } catch (e) { got = String(e); }
    if (JSON.stringify(got) !== JSON.stringify(c.expected)) {
      failed.push(c.name);
      if (verbose) console.log(`  FAIL ${d.name}: ${c.name}\n     got      ${JSON.stringify(got)}\n     expected ${JSON.stringify(c.expected)}`);
    }
  }
  console.log(`${d.name}: ${CASES.length - failed.length}/${CASES.length} cases`);
  if (!verbose) for (const f of failed) console.log(`  - ${f}`);
}
