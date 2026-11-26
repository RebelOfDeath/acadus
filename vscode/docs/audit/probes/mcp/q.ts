/* eslint-disable */
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startup, log, vscode } from './common';
import { FakeAcadusKb } from '@acadus/core/testing';
export async function run() {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'q-'));
  const fake = await FakeAcadusKb.create(path.join(scratch, 'tool'), { version: '2.1.0' });
  await vscode.workspace.getConfiguration('acadus').update('knowledgeBase.executablePath', fake.executable, vscode.ConfigurationTarget.Workspace);
  const s = await startup();
  s.setAnswer('Allow');
  const st = await s.call('acadus_kb_status'); log('status', st.text.slice(0, 200));
  const r = await s.call('acadus_kb_create');
  log('create', r.isError, r.text.slice(0, 500));
  log('calls', JSON.stringify((await fake.calls()).map((c) => c.join(' '))).slice(0, 600));
  await s.close();
}
