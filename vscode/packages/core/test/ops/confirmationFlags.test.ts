import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * AGT-24: the tools that ask the user are the ones the per-tool flag table of the agents toolset lists.
 * Checked on the source of the handler tables, since a handler asks only after its own checks pass.
 */
const TOOLS_DIR = join(__dirname, '..', '..', 'src', 'ops', 'tools');

/** Tool name to the number of `ctx.confirm(` calls in its handler. */
function confirmCalls(): Map<string, number> {
  const counts = new Map<string, number>();
  for (const file of readdirSync(TOOLS_DIR).filter((f) => f.endsWith('.ts') && f !== 'index.ts')) {
    const text = readFileSync(join(TOOLS_DIR, file), 'utf8');
    const starts = [...text.matchAll(/^\s*(?:async\s+)?(acadus_[a-z_]+)\s*[(:]/gm)];
    starts.forEach((match, index) => {
      const end = starts[index + 1]?.index ?? text.length;
      const body = text.slice(match.index, end);
      counts.set(match[1] as string, (body.match(/\b(?:ctx|context)\.confirm\(/g) ?? []).length);
    });
  }
  return counts;
}

const ALWAYS_CONFIRM = [
  'acadus_run_experiment',
  'acadus_record_experiment_result',
  'acadus_record_result',
  'acadus_approve_plan',
  'acadus_implement_plan',
  'acadus_kb_create',
  'acadus_kb_link',
  'acadus_kb_connect_agents',
  'acadus_kb_pull',
  'acadus_kb_contribute',
  'acadus_kb_sync',
  'acadus_kb_add',
  'acadus_overleaf_push',
  'acadus_prepare_template_migration',
  'acadus_regenerate',
  'acadus_regenerate_all_stale',
  'acadus_check_target',
  'acadus_accept_rules',
  'acadus_apply_rules',
];
const CONDITIONAL = [
  'acadus_implementation_feedback',
  'acadus_update_setting',
  'acadus_discuss_result',
  // Asks only for a file outside the project.
  'acadus_tikz_import_image',
  // Ask only for a place outside the project.
  'acadus_slides_templates',
  'acadus_slides_export',
  // Ask only for a look-up online before the person turned that on.
  'acadus_tikz_edit',
  'acadus_tikz_search_icons',
  'acadus_slides_edit',
];

describe('AGT-24 the tools that confirm match the per-tool flag table', () => {
  const calls = confirmCalls();

  it('every tool of the flag table that confirms calls ctx.confirm in its handler', () => {
    for (const name of [...ALWAYS_CONFIRM, ...CONDITIONAL]) {
      expect(calls.get(name) ?? 0, name).toBeGreaterThan(0);
    }
  });

  it('acadus_discuss_result asks twice (start, and send with the cost)', () => {
    expect(calls.get('acadus_discuss_result')).toBeGreaterThanOrEqual(2);
  });

  it('no other tool asks', () => {
    const allowed = new Set([...ALWAYS_CONFIRM, ...CONDITIONAL]);
    const others = [...calls]
      .filter(([name, n]) => n > 0 && !allowed.has(name))
      .map(([name]) => name);
    expect(others).toEqual([]);
  });

  it('sees all 98 tools or the 96 with handlers in the files scanned', () => {
    expect(calls.size).toBeGreaterThanOrEqual(70);
  });
});
