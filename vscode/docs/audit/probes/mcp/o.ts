/* eslint-disable */
import { startup, log } from './common';
import { FakeAgentEngine } from '@acadus/core/testing';
import { AgentEngineRegistryKey } from '@acadus/core';
export async function run() {
  const s = await startup();
  s.ext.exports.shell.workspaces.list()[0].get(AgentEngineRegistryKey).register(new FakeAgentEngine());
  s.setAnswer('Deny'); s.window.messages.length = 0;
  for (const n of ['acadus_compile_manuscript', 'acadus_check_citations', 'acadus_check_environment', 'acadus_agent_engines', 'acadus_overleaf_pull']) {
    const r = await s.call(n, n === 'acadus_agent_engines' ? { check: true, engine: 'fake' } : {});
    log(n, r.isError, r.text.slice(0, 90).replace(/\n/g, ' '));
  }
  log('modals', s.window.messages.filter((m: any) => m.modal).length);
  await s.close();
}
