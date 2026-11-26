// node scripts/run-adapter.mjs <adapter> <case dir>  ->  prints the adapter's JSON result on stdout
import { adapters } from './adapters.mjs';
const [name, dir] = process.argv.slice(2);
const adapter = adapters.find((a) => a.name === name);
if (!adapter) { console.error('unknown adapter', name); process.exit(2); }
try {
  const result = await adapter.build(dir);
  process.stdout.write(JSON.stringify(result));
} catch (e) {
  process.stdout.write(JSON.stringify({ crash: `${e?.constructor?.name}: ${String(e?.message).split('\n')[0]}` }));
}
