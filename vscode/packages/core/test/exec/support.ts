import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ExpHarness } from '../exp/support/harness';
import { createExpHarness, pathWithoutAcadusExp } from '../exp/support/harness';
import { expRegistrations } from '../exp/support/setup';
import { createExecRegistration } from '../../src/exec';
import type { Producer } from '../../src/model/provenance';
import { type ExecutionService } from '../../src/contracts/services';
import { ExecutionServiceKey } from '../../src/contracts/services';
import { parseRunRecord } from '../../src/records';
import type { RunRecord } from '../../src/model/runRecord';
import { readdir, readFile } from 'node:fs/promises';

/** Whether a Python 3 answers `--version` on the PATH the harness gives to child processes. */
export const pythonOnPath: boolean = ['python3', 'python'].some((name) => {
  const result = spawnSync(name, ['--version'], {
    env: { ...process.env, PATH: pathWithoutAcadusExp() },
    encoding: 'utf8',
  });
  return result.status === 0;
});

/** A workspace that runs producers with the built-in runner. */
export async function createBuiltInHarness(
  options: { hostileName?: boolean; env?: Record<string, string | undefined> } = {},
): Promise<ExpHarness> {
  const h = await createExpHarness({
    registrations: [...expRegistrations(), createExecRegistration()],
    hostileName: options.hostileName,
    env: options.env,
    workspaceSettings: { 'acadus.runner.kind': 'built-in' },
  });
  return h;
}

export function execution(h: ExpHarness): ExecutionService {
  return h.workspace.get(ExecutionServiceKey);
}

/** A producer with the defaults of the manifest parser. */
export function producer(over: Partial<Producer> & { id: string; script: string }): Producer {
  return {
    interpreter: 'project',
    inputs: [],
    artifacts: [],
    args: [],
    env: {},
    tests: [],
    ...over,
  };
}

/** Removes the leading newline and the common indentation of a template literal. */
export function dedent(body: string): string {
  const lines = body.replace(/^\n/, '').split('\n');
  const indents = lines.filter((l) => l.trim() !== '').map((l) => /^ */.exec(l)![0].length);
  const cut = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(cut)).join('\n');
}

/** Write a script under `scripts/` and return its project-relative path. */
export async function script(h: ExpHarness, name: string, body: string): Promise<string> {
  const rel = `scripts/${name}`;
  const file = path.join(h.project.dir, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, dedent(body));
  return rel;
}

/** The records in `.acadus/runs/` with content, oldest name first. */
export async function records(h: ExpHarness): Promise<RunRecord[]> {
  const names = (await readdir(h.runsDir)).filter((n) => n.endsWith('.json')).sort();
  const out: RunRecord[] = [];
  for (const name of names) {
    const text = await readFile(path.join(h.runsDir, name), 'utf8');
    if (text.length > 0) out.push(parseRunRecord(text, name.replace(/\.json$/, '')));
  }
  return out;
}
