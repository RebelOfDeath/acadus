#!/usr/bin/env node
// Counts checklist items per area and per owning workstream, and links actions.md.
//
// Usage:
//   node parity-index.mjs counts [parityDir]    print the counts as markdown tables
//   node parity-index.mjs link [parityDir]      replace {{items:<id>}} placeholders in actions.md
//   node parity-index.mjs check [parityDir]     report items without exactly one valid Owner, duplicate ids
//
// An item is a level-3 heading `### <PREFIX>-<number> <title>` followed by bullet fields. The
// Owner field is `- **Owner:** C1` (one of C1..C8, E1..E7). Actions referenced by an item are in
// `- **Actions:** Acadus.X, Acadus.Y`.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [, , command = 'counts', dirArg] = process.argv;
const dir = dirArg ?? join(here, '..');

const AREA_FILES = [
  'setup', 'provenance', 'running', 'manuscript', 'rewrites', 'references', 'overleaf',
  'knowledge-base', 'ideation-experiments', 'implementation', 'agents', 'settings',
  'cross-cutting', 'actions', 'on-disk',
];
const OWNERS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7'];
const HEADING = /^### ([A-Z]+-\d+)\s+(.*)$/;

function parseItems(area) {
  const text = readFileSync(join(dir, `${area}.md`), 'utf8');
  const items = [];
  let current = null;
  for (const line of text.split('\n')) {
    const h = HEADING.exec(line);
    if (h) {
      current = { area, id: h[1], title: h[2], owners: [], actions: [], line };
      items.push(current);
      continue;
    }
    if (/^#{1,2} /.test(line)) { current = null; continue; }
    if (!current) continue;
    const owner = /^- \*\*Owner:\*\*\s*(.*)$/.exec(line);
    if (owner) current.owners.push(owner[1].trim());
    const actions = /^- \*\*Actions:\*\*\s*(.*)$/.exec(line);
    if (actions) current.actions.push(...actions[1].split(/[,\s]+/).map((a) => a.replace(/[`.]+$/, '')).filter((a) => a.startsWith('Acadus.')));
  }
  return items;
}

const files = new Set(readdirSync(dir));
const all = AREA_FILES.filter((a) => files.has(`${a}.md`)).flatMap(parseItems);

if (command === 'counts') {
  const byArea = new Map();
  const byOwner = new Map(OWNERS.map((o) => [o, 0]));
  const matrix = new Map();
  for (const item of all) {
    byArea.set(item.area, (byArea.get(item.area) ?? 0) + 1);
    const owner = item.owners[0];
    byOwner.set(owner, (byOwner.get(owner) ?? 0) + 1);
    const key = `${item.area}|${owner}`;
    matrix.set(key, (matrix.get(key) ?? 0) + 1);
  }
  const areas = AREA_FILES.filter((a) => byArea.has(a));
  console.log('| Area | File | Items |');
  console.log('|---|---|---|');
  for (const a of areas) console.log(`| ${a} | \`${a}.md\` | ${byArea.get(a)} |`);
  console.log(`| Total | | ${all.length} |`);
  console.log('');
  console.log('| Workstream | Items |');
  console.log('|---|---|');
  for (const o of OWNERS) console.log(`| ${o} | ${byOwner.get(o) ?? 0} |`);
  console.log('');
  console.log(`| Area | ${OWNERS.join(' | ')} |`);
  console.log(`|---|${OWNERS.map(() => '---').join('|')}|`);
  for (const a of areas) console.log(`| ${a} | ${OWNERS.map((o) => matrix.get(`${a}|${o}`) ?? '').join(' | ')} |`);
} else if (command === 'check') {
  let bad = 0;
  const seen = new Map();
  for (const item of all) {
    if (seen.has(item.id)) { console.log(`duplicate id ${item.id} in ${item.area} and ${seen.get(item.id)}`); bad++; }
    seen.set(item.id, item.area);
    if (item.owners.length !== 1 || !OWNERS.includes(item.owners[0])) {
      console.log(`${item.id} (${item.area}): owner field is ${JSON.stringify(item.owners)}`); bad++;
    }
  }
  console.log(bad === 0 ? `ok: ${all.length} items` : `${bad} problem(s)`);
  process.exit(bad === 0 ? 0 : 1);
} else if (command === 'link') {
  const byAction = new Map();
  for (const item of all) {
    if (item.area === 'actions') continue;
    for (const action of item.actions) {
      if (!byAction.has(action)) byAction.set(action, []);
      if (!byAction.get(action).includes(item.id)) byAction.get(action).push(item.id);
    }
  }
  const path = join(dir, 'actions.md');
  const text = readFileSync(path, 'utf8');
  let missing = 0;
  // A placeholder {{items:KEY}} becomes <!--items:KEY-->IDS<!--/items-->, and the linked form is replaced on later runs.
  const pattern = /\{\{items:([^}]+)\}\}|<!--items:([^>]+?)-->.*?<!--\/items-->/g;
  const out = text.replace(pattern, (_, k1, k2) => {
    const key = (k1 ?? k2).trim();
    const ids = byAction.get(key);
    if (!ids) missing++;
    return `<!--items:${key}-->${ids ? ids.join(', ') : 'none (no area item cites this action)'}<!--/items-->`;
  });
  writeFileSync(path, out);
  console.log(`linked ${byAction.size} actions; ${missing} without a citing item`);
} else {
  console.error('unknown command');
  process.exit(2);
}
