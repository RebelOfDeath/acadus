import { performance } from 'node:perf_hooks';
import { RegexDetector } from '../src/regexDetector.js';
import { NaiveRegexDetector } from '../src/naiveRegexDetector.js';
import { TreeSitterDetector } from '../src/treeSitterDetector.js';
import { grammarWasm, runtimeWasm } from '../src/wasmPaths.js';
import { makeLargeSource } from './largeSource.js';

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;
const mb = (n: number) => (n / 1024 / 1024).toFixed(1);

const source = makeLargeSource(5000);
const lines = source.split('\n').length;

const rss0 = process.memoryUsage().rss;
const t0 = performance.now();
const ts = await TreeSitterDetector.create({ runtimeWasm, grammarWasm });
const initMs = performance.now() - t0;
const rss1 = process.memoryUsage().rss;

const out: Record<string, unknown> = { lines, bytes: source.length, treeSitterInitMs: +initMs.toFixed(1), rssAfterInitMb: +mb(rss1 - rss0) };
for (const d of [ts, new RegexDetector(), new NaiveRegexDetector()]) {
  const t = performance.now();
  const first = d.detect(source);
  const firstMs = performance.now() - t;
  const times: number[] = [];
  for (let i = 0; i < 30; i++) {
    const s = performance.now();
    d.detect(source);
    times.push(performance.now() - s);
  }
  out[d.name] = { candidates: first.length, firstMs: +firstMs.toFixed(1), medianMs: +median(times).toFixed(1), minMs: +Math.min(...times).toFixed(1) };
}
out.rssAfterRunsMb = +mb(process.memoryUsage().rss - rss0);
console.log(JSON.stringify(out, null, 2));
