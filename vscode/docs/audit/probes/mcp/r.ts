/* eslint-disable */
import { readFileSync } from 'node:fs';
import { startup, log, vscode } from './common';
export async function run() {
  const s = await startup();
  let r = await s.call('acadus_overleaf_connect', { remoteUrl: 'https://git.overleaf.com/64a1b2c3d4e5f6a7b8c9d0e1', token: 'olp_secret123' });
  log('connect', r.isError, r.text);
  const ws = s.ext.exports.shell.workspaces.list()[0];
  log('setting', vscode.workspace.getConfiguration('acadus').get('overleaf.remoteUrl'));
  const settingsJson = readFileSync(ws.root + '/.vscode/settings.json', 'utf8');
  log('token in settings.json', settingsJson.includes('olp_secret'));
  r = await s.call('acadus_overleaf_connect', { remoteUrl: 'https://git.overleaf.com/64a1b2c3d4e5f6a7b8c9d0e2' });
  log('connect without token', r.isError, r.text);
  r = await s.call('acadus_overleaf_connect', { remoteUrl: 'not a url' });
  log('bad url', r.isError, r.text);
  r = await s.call('acadus_status'); log('status overleaf', JSON.stringify(r.json.overleafConnected));
  await s.close();
}
