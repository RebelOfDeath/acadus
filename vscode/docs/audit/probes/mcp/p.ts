/* eslint-disable */
import { startup, log } from './common';
export async function run() {
  const s = await startup();
  s.setAnswer('Deny'); s.window.messages.length = 0;
  const r = await s.call('acadus_regenerate_all_stale');
  log('workspace brave true, user unset ->', r.isError, r.text, 'modals', s.window.messages.filter((m: any) => m.modal).length);
  await s.close();
}
