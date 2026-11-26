/* eslint-disable */
import { writeFileSync, readFileSync } from 'node:fs';
import { startup, log, TOOLS_JSON, vscode } from './common';
export async function run() {
  const s = await startup();
  const ws = s.ext.exports.shell.workspaces.list()[0];
  writeFileSync(ws.root + '/scripts/talk.py', "import sys,json\nprint('hello out '*30)\nsys.stderr.write('warn err\\n')\njson.dump({'v':1},open('results/talk.json','w'))\n");
  let r = await s.call('acadus_register_producer', { script: 'scripts/talk.py', producerId: 'talk', artifacts: [{ id: 'talk_v', kind: 'value', path: 'results/talk.json', selector: '$.v' }] });
  log('register', r.isError, r.text.slice(0, 100));
  await s.setBrave(true);
  r = await s.call('acadus_regenerate', { producerId: 'talk' });
  log('regen', r.isError, r.text.slice(0, 300));
  await s.setBrave(undefined);
  const runId = r.json.runs[0].runId;
  for (const args of [{}, { stream: 'stderr' }, { stream: 'stdout', maxChars: 20 }]) {
    const l = await s.call('acadus_read_run_log', { runId, ...args });
    log('log', JSON.stringify(args), l.isError, JSON.stringify(l.text.slice(0, 120)));
  }
  const runs = await s.call('acadus_list_runs', { producerId: 'talk' });
  log('runs', JSON.stringify(runs.json.runs[0]));
  await s.call('acadus_set_secret', { name: 'ai_api_key', value: 'k1' });
  const c = await s.call('acadus_set_secret', { name: 'ai_api_key', value: '' });
  log('clear', c.text);
  const stored = await (s.ext.exports.shell.platform as any).secrets.get('acadus.ai.apiKey');
  log('stored after clear', JSON.stringify(stored));
  await s.close();
}
