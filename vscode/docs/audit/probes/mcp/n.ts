/* eslint-disable */
import { readFileSync } from 'node:fs';
import { startup, log, TOOLS_JSON } from './common';
export async function run() {
  const s = await startup();
  const spec = JSON.parse(readFileSync(TOOLS_JSON, 'utf8'));
  const confirming = new Set(spec.tools.filter((t: any) => t.requiresConfirmation).map((t: any) => t.name));
  log('confirming per json', confirming.size, [...confirming].join(' '));
  s.setAnswer('Deny'); s.window.messages.length = 0;
  const args: Record<string, any> = {
    acadus_explain_freshness: { producerId: 'eda' }, acadus_read_run_log: { runId: 'x' }, acadus_experiment_status: { experimentId: 'x' }, acadus_experiment_compare: { experimentId: 'x' },
    acadus_cancel_experiment: { experimentId: 'x' }, acadus_export_run: { runId: 'x' }, acadus_plan_idea: { ideaId: 'x' }, acadus_review_implementation: { planId: 'x' }, acadus_mark_plan_implemented: { planId: 'x' },
    acadus_kb_plan_add: { items: ['a'] }, acadus_detect_artifacts: { script: 'scripts/eda.py' }, acadus_declare_artifact: { script: 'scripts/eda.py', artifactId: 'a', kind: 'bogus', path: 'p' },
    acadus_register_producer: { script: 'scripts/none.py' }, acadus_bind_figure: { texFile: 'paper/main.tex', line: 1, artifactId: 'x' }, acadus_overleaf_connect: { remoteUrl: '' },
    acadus_overleaf_show_conflict: { path: 'x' }, acadus_overleaf_resolve_conflicts: { resolutions: [] }, acadus_apply_template_migration: {}, acadus_install_skill: { skillId: 'x' },
    acadus_zotero_search: { query: 'zzzzqqq' }, acadus_zotero_collection_items: { collectionKey: 'X' }, acadus_bib_add_references: { itemKeys: [] }, acadus_bib_remove_reference: { citeKey: 'x' },
    acadus_bib_resolve_conflicts: { resolutions: [] }, acadus_propagate_from_outputs: { producerId: 'x' }, acadus_apply_rewrite: { rewriteId: 'x' }, acadus_discard_rewrite: { rewriteId: 'x' },
    acadus_set_secret: { name: 'x', value: '' }, acadus_idea_trajectory: { ideaId: 'x' }, acadus_initialize_project: { dryRun: true }, acadus_kb_open: {}, acadus_plans: {},
  };
  const declined: string[] = []; let n = 0;
  for (const t of spec.tools) {
    if (confirming.has(t.name)) continue;
    if (['acadus_compile_manuscript', 'acadus_check_citations', 'acadus_check_environment', 'acadus_agent_engines', 'acadus_overleaf_pull', 'acadus_overleaf_push'].includes(t.name)) continue;
    const r = await s.call(t.name, args[t.name] ?? {});
    n++;
    if (/declined/i.test(r.text)) declined.push(t.name);
  }
  log('non-confirming tools called', n, 'declined', JSON.stringify(declined), 'modals', s.window.messages.filter((m: any) => m.modal).length);
  await s.close();
}
