/* eslint-disable */
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startup, log, vscode } from './common';
import { FakeAcadusKb } from '@acadus/core/testing';
export async function run() {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'l-'));
  const fake = await FakeAcadusKb.create(path.join(scratch, 'tool'), { version: '2.1.0' });
  await vscode.workspace.getConfiguration('acadus').update('knowledgeBase.executablePath', fake.executable, vscode.ConfigurationTarget.Workspace);
  const s = await startup();
  const modals = () => s.window.messages.filter((m: any) => m.modal).map((m: any) => [m.message, (m.detail ?? '').slice(0, 260)]);
  s.setAnswer('Allow'); s.window.messages.length = 0;
  let r = await s.call('acadus_discuss_result', { resultId: 'result-fake-nk2cvj' });
  log('no send', r.isError, r.text.slice(0, 400), JSON.stringify(modals()));
  s.window.messages.length = 0;
  r = await s.call('acadus_discuss_result', { resultId: 'result-fake-nk2cvj', send: true });
  log('send allow', r.isError, r.text.slice(0, 500), JSON.stringify(modals()));
  log('says', JSON.stringify(await fake.sayCalls()));
  // second confirm denied
  let n = 0;
  (s.window as any).showMessage = (req: any) => { s.window.messages.push(req); if (!req.modal) return Promise.resolve(undefined); n++; return Promise.resolve(n % 2 === 1 ? 'Allow' : 'Deny'); };
  s.window.messages.length = 0; n = 0;
  r = await s.call('acadus_discuss_result', { resultId: 'result-fake-nk2cvj', send: true });
  log('second deny', r.isError, r.text.slice(0, 300), JSON.stringify(modals()));
  log('says after', JSON.stringify(await fake.sayCalls()).length);
  await s.close();
}
