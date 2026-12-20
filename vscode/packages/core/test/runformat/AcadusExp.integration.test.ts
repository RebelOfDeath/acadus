import { readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGitHead, git, initRepo, nodeFs, nodeRunner, put } from '../git/gitSupport';
import { registerGitServices } from '../../src/git';
import type { Producer } from '../../src/model/provenance';
import type { RunRecord } from '../../src/model/runRecord';
import { createDiskTree } from '../../src/node';
import {
  encodeRunRecord,
  parseRunRecord,
  readRunRecordVersion,
  registerRecordServices,
  RunExportServiceKey,
  RunRecordStoreKey,
} from '../../src/records';
import {
  inputsHashV2,
  outputHashOf,
  parseLosslessJson,
  type JsonObjectNode,
} from '../../src/runformat';
import { createTestWorkspace } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { NodeFileSystem, SystemClock } from '../../src/node';

/**
 * Opt-in (`npm run test:tools`): runs the real acadus-exp on a temporary copy of a tiny git project and checks that the
 * fingerprint, the git state, the record and the export this port computes match what acadus-exp wrote, as the plugin's
 * `expIntegrationTest` does. Skips without an acadus-exp: ACADUS_EXP_EXECUTABLE, the checkout's `.venv`, `PATH`, or
 * `~/.local/bin`.
 */
async function findAcadusExp(): Promise<string | undefined> {
  const fromEnv = process.env['ACADUS_EXP_EXECUTABLE'];
  if (fromEnv !== undefined && (await nodeRunner.findExecutable(fromEnv)) !== undefined)
    return fromEnv;
  return nodeRunner.findExecutable('acadus-exp', {
    extraDirs: [path.join(os.homedir(), '.local', 'bin')],
  });
}

const executable = await findAcadusExp();

const manifest = `version: 2
producers:
  - id: train
    run: {kind: python, script: scripts/train.py}
    inputs: [data/in.csv, "data/extra/*.csv"]
    params:
      lr: {default: 0.1}
    artifacts:
      - {id: acc, kind: value, path: out/m.json, selector: "$.acc", format: ".2%"}
      - {id: fig, kind: figure, path: out/fig.txt}
`;

const train: Producer = {
  id: 'train',
  script: 'scripts/train.py',
  interpreter: 'project',
  inputs: ['data/in.csv', 'data/extra/*.csv'],
  artifacts: [
    { id: 'acc', kind: 'value', path: 'out/m.json', selector: '$.acc', format: '.2%' },
    { id: 'fig', kind: 'figure', path: 'out/fig.txt' },
  ],
  args: [],
  env: {},
  tests: [],
};

const projects = useTempProjects();

async function setUpProject(): Promise<string> {
  const project = await projects.create(undefined, { prefix: 'acadus exp ü ' });
  const dir = project.dir;
  await put(dir, '.acadus/manifest.yaml', manifest);
  await put(dir, 'data/in.csv', 'a\n1\n');
  await put(dir, 'data/extra/b.csv', 'b\n2\n');
  await put(
    dir,
    'scripts/train.py',
    `import json, os
os.makedirs("out", exist_ok=True)
json.dump({"acc": 0.9123}, open("out/m.json", "w"))
open("out/fig.txt", "w").write("figure for " + os.environ["ACADUS_PARAM_LR"])
`,
  );
  await put(dir, '.gitignore', '.acadus/\nout/\n');
  await initRepo(dir);
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

async function exp(dir: string, ...args: string[]): Promise<Record<string, unknown>> {
  const result = await nodeRunner.run({
    argv: [executable!, '-q', '--project', dir, ...args],
    cwd: dir,
    timeoutMs: 100_000,
  });
  const line = result.stdout.trim().split('\n').at(-1) ?? '{}';
  const parsed = JSON.parse(line) as Record<string, unknown>;
  expect(parsed['status'], `${args.join(' ')}: ${result.stdout}${result.stderr}`).toBe('success');
  return parsed;
}

function workspaceAt(root: string) {
  return createTestWorkspace({
    root,
    platform: { fs: new NodeFileSystem(), process: nodeRunner, clock: new SystemClock() },
    registrations: [registerRecordServices, registerGitServices],
  }).workspace;
}

async function ownInputsHash(dir: string, record: RunRecord): Promise<string> {
  const recordText = await readFile(
    path.join(dir, '.acadus', 'runs', `${record.run_id}.json`),
    'utf8',
  );
  // Params are read with their number literals, as the record wrote them.
  const params = (parseLosslessJson(recordText) as JsonObjectNode).entries.get('params') as
    JsonObjectNode | undefined;
  return inputsHashV2(
    createDiskTree(dir),
    train,
    record.environment_identity!,
    params,
    record.seed,
  );
}

describe.skipIf(executable === undefined)('a real acadus-exp run (integration)', () => {
  it('gives the record, fingerprint and git state this port computes', async () => {
    const dir = await setUpProject();
    const run = await exp(dir, 'run', 'train', '--param', 'lr=0.5', '--seed', '7');
    const runId = run['run_id'] as string;

    const store = workspaceAt(dir).get(RunRecordStoreKey);
    const found = await store.find(runId);
    expect(found).toBeDefined();
    const record = found!.record;
    expect(record.runner).toBe('acadus-exp');
    expect(record.state).toBe('finished');
    expect(record.seed).toBe(7);
    expect(record.params).toEqual({ lr: 0.5 });
    expect(record.fingerprint_version).toBe(2);

    // The inputs hash under this port's version 2 rules, with the identity, params and seed the record states.
    expect(
      await ownInputsHash(dir, record),
      'inputs hash: acadus-exp and this port must agree',
    ).toBe(record.inputs_hash);
    for (const artifact of train.artifacts) {
      const bytes = await readFile(path.join(dir, ...artifact.path.split('/')));
      expect(outputHashOf(artifact, bytes), `output hash of ${artifact.id}`).toBe(
        record.outputs_hash?.[artifact.id],
      );
    }
    // The git state of the run, by this port's rules.
    const state = await createGitHead().inspect(path.join(dir, 'scripts', 'train.py'), {
      ownFiles: ['scripts/train.py', 'data/in.csv', 'data/extra/*.csv'],
      ownBase: dir,
    });
    expect(state.commit).toBe(record.produced_at_commit);
    expect(state.dirty).toBe(record.produced_dirty);
    expect(state.dirty).toBe(false);
    expect(record.in_git).toBe(true);
    expect(record.patch_hash).toBeUndefined();
  });

  it('reads and rewrites the record it wrote without losing a key', async () => {
    const dir = await setUpProject();
    const run = await exp(dir, 'run', 'train');
    const file = path.join(dir, '.acadus', 'runs', `${run['run_id'] as string}.json`);
    const text = await readFile(file, 'utf8');
    expect(readRunRecordVersion(text)).toBe(2);
    const rewritten = JSON.parse(
      encodeRunRecord(parseRunRecord(text, run['run_id'] as string)),
    ) as unknown;
    expect(rewritten).toEqual(JSON.parse(text));
  });

  it('agrees on the dirty flag and the patch hash of a run on a changed tree', async () => {
    const dir = await setUpProject();
    // A tracked change, and an untracked input that matches a glob.
    await writeFile(path.join(dir, 'data', 'in.csv'), 'a\n1\n2\n');
    await put(dir, 'data/extra/new.csv', 'new\n');
    const run = await exp(dir, 'run', 'train');
    const record = (await workspaceAt(dir)
      .get(RunRecordStoreKey)
      .find(run['run_id'] as string))!.record;
    expect(record.produced_dirty).toBe(true);
    expect(record.patch_hash).toMatch(/^sha256:[0-9a-f]{64}$/);

    const state = await createGitHead().inspect(path.join(dir, 'scripts', 'train.py'), {
      ownFiles: ['scripts/train.py', 'data/in.csv', 'data/extra/*.csv'],
      ownBase: dir,
    });
    expect(state.dirty).toBe(true);
    expect(state.commit).toBe(record.produced_at_commit);
    expect(state.patchHash, 'patch hash: acadus-exp and this port must agree').toBe(
      record.patch_hash,
    );
    expect(await ownInputsHash(dir, record)).toBe(record.inputs_hash);
  });

  it('writes the same export as acadus-exp, byte for byte', async () => {
    const dir = await setUpProject();
    const run = await exp(dir, 'run', 'train', '--param', 'lr=0.25', '--seed', '3');
    const runId = run['run_id'] as string;
    await exp(dir, 'export', runId);
    const exportFile = path.join(dir, '.acadus', 'exports', `${runId}.json`);
    const theirs = await readFile(exportFile, 'utf8');

    const exported = await workspaceAt(dir).get(RunExportServiceKey).export(runId);
    expect(exported.file).toBe(exportFile);
    const ours = await nodeFs.readText(exportFile);
    expect(JSON.parse(ours)).toEqual(JSON.parse(theirs));
    expect(ours).toBe(theirs);
  });

  it('gives a version 1 export that acadus-exp accepts as a subset of version 2', async () => {
    const dir = await setUpProject();
    const run = await exp(dir, 'run', 'train');
    const runId = run['run_id'] as string;
    const service = workspaceAt(dir).get(RunExportServiceKey);
    const one = (await service.export(runId, 'acadus-run/1')).export;
    const two = (await service.export(runId, 'acadus-run/2')).export;
    expect(one.format).toBe('acadus-run/1');
    expect(one.producer).toEqual(two.producer);
    expect(one.fingerprint.inputsHash).toBe(two.fingerprint.inputsHash);
    expect('runner' in one.run).toBe(false);
  });
});
