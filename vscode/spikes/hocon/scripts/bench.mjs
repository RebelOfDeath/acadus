// Parse and resolve cost of the preferred parser on the real reference.conf and on a large file.
import { parseFile, empty } from '@o3co/ts.hocon';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ref = join(root, 'fixtures', 'reference.conf');
const time = (label, n, fn) => { for (let i = 0; i < 20; i++) fn(); const t = performance.now(); for (let i = 0; i < n; i++) fn(); console.log(`${label}: ${((performance.now() - t) / n).toFixed(3)} ms`); };
time('reference.conf: parseFile + resolve + toObject', 500, () => parseFile(ref).resolve().toObject());
time('three layers (reference + user + project) with withFallback', 500, () => {
  const r = parseFile(ref, { resolveSubstitutions: false });
  const u = parseFile(ref, { resolveSubstitutions: false });
  const p = parseFile(ref, { resolveSubstitutions: false });
  return p.withFallback(u).withFallback(r).resolve().getString('acadus.ai.provider');
});
