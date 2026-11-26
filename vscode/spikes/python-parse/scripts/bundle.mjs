// Bundles each backend the way the extension would (CommonJS, minified, Node platform) and prints sizes.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, statSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

mkdirSync('dist', { recursive: true });
const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', minify: true, logLevel: 'error' };
await build({ ...common, entryPoints: ['src/treeSitterDetector.ts'], outfile: 'dist/tree-sitter-backend.cjs',
  // The ESM entry of web-tree-sitter reads import.meta.url, which is empty in a CommonJS bundle. Use its CommonJS build.
  alias: { 'web-tree-sitter': './node_modules/web-tree-sitter/web-tree-sitter.cjs' } });
await build({ ...common, entryPoints: ['src/regexDetector.ts'], outfile: 'dist/regex-backend.cjs' });
copyFileSync('node_modules/web-tree-sitter/web-tree-sitter.wasm', 'dist/web-tree-sitter.wasm');
copyFileSync('node_modules/tree-sitter-python/tree-sitter-python.wasm', 'dist/tree-sitter-python.wasm');

const rows = ['tree-sitter-backend.cjs', 'regex-backend.cjs', 'web-tree-sitter.wasm', 'tree-sitter-python.wasm'].map((f) => {
  const buf = readFileSync(`dist/${f}`);
  return { file: f, bytes: statSync(`dist/${f}`).size, gzip: gzipSync(buf).length };
});
const kb = (n) => (n / 1024).toFixed(1) + ' KB';
for (const r of rows) console.log(r.file.padEnd(28), kb(r.bytes).padStart(10), 'gzip', kb(r.gzip).padStart(9));
const ts = rows.slice(0, 1).concat(rows.slice(2));
console.log('tree-sitter total'.padEnd(28), kb(ts.reduce((a, r) => a + r.bytes, 0)).padStart(10), 'gzip', kb(ts.reduce((a, r) => a + r.gzip, 0)).padStart(9));
