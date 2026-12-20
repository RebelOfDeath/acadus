const { performance } = require('node:perf_hooks');
const path = require('node:path');
const t0 = performance.now();
const { TreeSitterDetector } = require('../dist/tree-sitter-backend.cjs');
const importMs = performance.now() - t0;
const rss0 = process.memoryUsage().rss;
(async () => {
  const t1 = performance.now();
  const d = await TreeSitterDetector.create({ runtimeWasm: path.join(__dirname, '../dist/web-tree-sitter.wasm'), grammarWasm: path.join(__dirname, '../dist/tree-sitter-python.wasm') });
  const initMs = performance.now() - t1;
  const t2 = performance.now();
  const r = d.detect('plt.savefig("a.png")\n');
  console.log(JSON.stringify({ importMs: +importMs.toFixed(1), initMs: +initMs.toFixed(1), firstTinyParseMs: +(performance.now() - t2).toFixed(1), rssDeltaMb: +((process.memoryUsage().rss - rss0) / 1048576).toFixed(1), found: r.length }));
})();
