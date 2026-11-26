/* eslint-disable */
import { startup, log } from './common';
export async function run() {
  const s = await startup();
  const g = (await s.call('acadus_get_settings')).json.settings as any[];
  log('count', g.length);
  log('keys', g.map((x) => `${x.key}:${x.scope}:${x.writable ? 'w' : 'r'}`).join(' '));
  s.setAnswer('Allow'); s.window.messages.length = 0;
  for (const [k, v] of [['knowledgeBaseBudgetUsd', '2'], ['knowledgeBaseExternalPath', '/tmp/x'], ['knowledgeBaseConnection', 'command'], ['agentEngine.rewrite', 'codex-cli'], ['agentModel.rewrite', 'm1'], ['manuscriptRoot', 'paper/'], ['overleafLastSyncedCommit', 'abc'], ['paperTemplate', 'acm']]) {
    const r = await s.call('acadus_update_setting', { key: k, value: v });
    log('update', k, r.isError, r.text.slice(0, 220));
  }
  log('modals', JSON.stringify(s.window.messages.filter((m: any) => m.modal).map((m: any) => m.message)));
  await s.close();
}
