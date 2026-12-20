/* eslint-disable */
import { writeFileSync, appendFileSync } from 'node:fs';
import { startup, log, TOOLS_JSON } from './common';
import { resultShapeProblems } from '../../../../packages/core/test/ops/resultShape';

export async function run() {
  process.env['ACADUS_MCP_TOOLS_JSON'] = TOOLS_JSON;
  const s = await startup();
  const out = '/tmp/audit-mcp/a-out.txt';
  writeFileSync(out, '');
  async function t(name: string, args: Record<string, unknown> = {}, note = '') {
    const r = await s.call(name, args);
    const shape = r.json && !r.isError ? resultShapeProblems(name, r.json) : [];
    appendFileSync(out, `### ${name} ${JSON.stringify(args)} ${note}\nisError=${r.isError} proto=${r.protocolError ?? ''} shape=${JSON.stringify(shape)}\n${(r.text || '').slice(0, 1800)}\n\n`);
    log(name, JSON.stringify(args).slice(0, 80), r.isError ? 'ERR' : 'ok', shape.length ? 'SHAPE ' + JSON.stringify(shape) : '', r.isError ? r.text.slice(0, 200) : '');
    return r;
  }
  // read-only provenance
  await t('acadus_status', { reindex: true });
  await t('acadus_list_artifacts');
  await t('acadus_list_artifacts', { producerId: 'train', staleOnly: true });
  await t('acadus_list_producers');
  await t('acadus_explain_freshness', { producerId: 'train' });
  await t('acadus_explain_freshness', { producerId: 'nope' });
  await t('acadus_list_bindings');
  await t('acadus_verify_values');
  await t('acadus_list_runs');
  await t('acadus_list_runs', { limit: 0 });
  await t('acadus_read_run_log', { runId: 'nope' });
  await t('acadus_agent_jobs');
  await t('acadus_agent_jobs', { role: 'rewrite', status: 'bogus', limit: 500 });
  await t('acadus_agent_engines');
  await t('acadus_targets');
  await t('acadus_get_settings');
  await t('acadus_list_templates');
  await t('acadus_list_skills');
  await t('acadus_bib_status');
  await t('acadus_kb_status');
  await t('acadus_plans');
  await t('acadus_experiments');
  await t('acadus_detect_artifacts', { script: 'scripts/train.py' });
  await t('acadus_detect_artifacts', { script: 'scripts/missing.py' });
  await t('acadus_detect_artifacts', { script: '../../etc/passwd' });
  await s.close();
}
