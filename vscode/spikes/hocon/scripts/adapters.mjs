// One adapter per npm parser. Each builds the config the way AcadusConfig.buildConfig does:
//   full     = project.withFallback(user).withFallback(reference).resolve()
//   override = project.withFallback(user)
// with a layer that fails to parse replaced by an empty config and acadus.ai.http.api-key removed from the project layer.
// Parsers without withFallback get a plain deep merge of independently parsed layers, so a substitution in one layer
// cannot see a key from another layer (a real limitation, reported as such).
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const API_KEY = ['acadus', 'ai', 'http', 'api-key'];

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function deepMerge(high, low) {
  if (!isObject(high) || !isObject(low)) return high;
  const out = { ...low };
  for (const [k, v] of Object.entries(high)) out[k] = k in low && isObject(v) && isObject(low[k]) ? deepMerge(v, low[k]) : v;
  return out;
}
function removePath(obj, path) {
  if (!isObject(obj)) return false;
  const [head, ...rest] = path;
  if (!(head in obj)) return false;
  if (rest.length === 0) { delete obj[head]; return true; }
  return removePath(obj[head], rest);
}
function hasPath(obj, path) { let cur = obj; for (const p of path) { if (!isObject(cur) || !(p in cur)) return false; cur = cur[p]; } return true; }

/** Generic builder for parsers that return plain objects. parse(file, text) may be sync or async. */
function plainAdapter(name, parse) {
  return {
    name,
    async build(dir) {
      const errors = [];
      const load = async (file, layer) => {
        const p = join(dir, file);
        if (!existsSync(p)) return {};
        try { return (await parse(p, readFileSync(p, 'utf8'))) ?? {}; } catch (e) { errors.push(`${layer}: ${e.constructor?.name ?? 'Error'}: ${String(e.message).split('\n')[0]}`); return {}; }
      };
      const reference = await load('reference.conf', 'reference');
      const user = await load('user.conf', 'user');
      const project = await load('project.conf', 'project');
      const keyRemoved = removePath(project, API_KEY);
      const override = deepMerge(project, user);
      return { full: deepMerge(override, reference), override, keyRemoved, errors, typed: {} };
    }
  };
}

export const adapters = [];

// ---- @o3co/ts.hocon: the only one with withFallback / resolve --------------------------------------------------
{
  const mod = await import('@o3co/ts.hocon');
  const typedKinds = {
    string: (c, p) => c.getString(p), int: (c, p) => { const n = c.getNumber(p); if (!Number.isInteger(n)) throw new Error('not an int'); return n; },
    double: (c, p) => c.getNumber(p), bool: (c, p) => c.getBoolean(p), has: (c, p) => c.has(p),
    'duration-ms': (c, p) => c.getDuration(p, 'ms'), bytes: (c, p) => c.getBytes(p)
  };
  adapters.push({
    name: 'o3co',
    async build(dir) {
      const errors = [];
      const parseLayer = (file, layer, stripKey) => {
        const p = join(dir, file);
        if (!existsSync(p)) return mod.empty();
        try {
          let cfg = mod.parseFile(p, { resolveSubstitutions: false });
          if (stripKey && cfg.has(API_KEY.join('.'))) {
            // no withoutPath in the API: round-trip the layer through a plain object
            const obj = cfg.resolve({ allowUnresolved: true }).toObject();
            removePath(obj, API_KEY);
            cfg = mod.fromMap(obj);
            return [cfg, true];
          }
          return cfg;
        } catch (e) { errors.push(`${layer}: ${e.constructor?.name}: ${String(e.message).split('\n')[0]}`); return mod.empty(); }
      };
      let reference = mod.empty();
      if (existsSync(join(dir, 'reference.conf'))) { try { reference = mod.parseFile(join(dir, 'reference.conf'), { resolveSubstitutions: false }); } catch (e) { errors.push(`reference: ${e.message}`); } }
      const user = parseLayer('user.conf', 'user', false);
      let project = parseLayer('project.conf', 'project', true);
      let keyRemoved = false;
      if (Array.isArray(project)) { keyRemoved = true; project = project[0]; }
      const overrideOnly = project.withFallback(user);
      let full = null; let override = null;
      try { full = overrideOnly.withFallback(reference).resolve().toObject(); } catch (e) { errors.push(`resolve: ${e.constructor?.name}: ${String(e.message).split('\n')[0]}`); }
      try { override = overrideOnly.resolve({ allowUnresolved: true }).toObject(); } catch (e) { errors.push(`override: ${e.message}`); }
      const typed = {};
      if (full !== null && existsSync(join(dir, 'typed.txt'))) {
        const resolved = overrideOnly.withFallback(reference).resolve();
        for (const line of readFileSync(join(dir, 'typed.txt'), 'utf8').split('\n')) {
          if (!line.trim() || line.startsWith('#')) continue;
          const [kind, path] = [line.trim().split(/\s+/)[0], line.trim().split(/\s+/).slice(1).join(' ')];
          try { typed[`${kind} ${path}`] = typedKinds[kind](resolved, path); } catch (e) { typed[`${kind} ${path}`] = { error: e.constructor?.name }; }
        }
      }
      return { full, override, keyRemoved, errors, typed };
    }
  });
}

// ---- @pushcorn/hocon-parser (async, own include syntax, plugins) -------------------------------------------------
{
  const { parse } = require('@pushcorn/hocon-parser');
  adapters.push(plainAdapter('pushcorn', async (file) => JSON.parse(JSON.stringify(await parse({ url: file, strict: true })))));
}
// ---- hocon-config (line based; parseEnv and parseArgs off, otherwise it merges process.env into the result) ----------
{
  const { parseFile } = require('hocon-config');
  adapters.push(plainAdapter('hocon-config', (file) => parseFile(file, {})));
}
// ---- hocon-parser (hoconjs on npm is the same code, and its Node entry exports nothing, so it is not tested) ----
{
  const parseHocon = require('hocon-parser');
  adapters.push(plainAdapter('hocon-parser', (_f, text) => parseHocon(text)));
}
// ---- @tkint/hocon-parser (alpha) --------------------------------------------------------------------------------
{
  const { parseHocon } = require('@tkint/hocon-parser');
  adapters.push(plainAdapter('tkint', (_f, text) => parseHocon(text)));
}
// ---- ahocon (a HOCON superset, UNLICENSED) --------------------------------------------------------------------
{
  const { parse } = require('ahocon');
  adapters.push(plainAdapter('ahocon', (_f, text) => parse(text)));
}
// ---- hocon-web: libhocon (C++) compiled to WebAssembly; text in, no include of files ------------------------------
{
  const { hocon } = require('hocon-web');
  let wasm;
  adapters.push(plainAdapter('hocon-web', async (_f, text) => {
    wasm ??= await hocon();
    const cfg = new wasm.Config(text);
    try { return JSON.parse(cfg.toJSON()); } finally { cfg.delete(); }
  }));
}
