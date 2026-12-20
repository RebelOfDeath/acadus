// Builds the temporary project of the actionsB probes: a copy of the iris-classification example with acadus-exp
// (the scripted fake) as the runner, two experiments, targets, run records, and a git-free layout.
// Usage: node (bundled) setup.cjs <outDir>  -> prints the project folder.
import { chmod, copyFile, cp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  aggregateFile,
  compare,
  complete,
  running,
  TESTS,
} from '../../../../packages/core/test/exp/support/ExperimentFixtures';

const target = (name: string, host: string, isDefault: boolean, valid = true) => ({
  name,
  valid,
  default: isDefault,
  layers: {},
  problems: valid ? [] : [{ severity: 'error', message: "unknown host 'weird'", scope: name, field: 'host' }],
  summary: { host, scheduler: 'direct', env: 'venv' },
});
const THREE_TARGETS = {
  status: 'success',
  default: 'laptop',
  layers: [],
  problems: [],
  errors: 1,
  warnings: 0,
  targets: [target('laptop', 'local', true), target('box', 'gpu-box', false), target('bad', 'weird', false, false)],
};

async function main(): Promise<void> {
  const out = process.argv[2]!;
  const project = path.join(out, 'iris');
  const fake = path.join(out, 'fake');
  await mkdir(fake, { recursive: true });
  await cp('/Users/roham.koohestani/Desktop/JetBrains/acadus/acadus-plugin/examples/iris-classification', project, {
    recursive: true,
  });
  const exe = path.join(fake, 'acadus-exp');
  await copyFile(path.resolve(process.env['REPO_ROOT'] ?? '.', 'packages', 'test-fixtures', 'fixtures', 'fake-acadus-exp', 'acadus-exp'), exe);
  await chmod(exe, 0o755);
  const w = (name: string, json: unknown) => writeFile(path.join(fake, name), JSON.stringify(json));
  await w('targets.json', THREE_TARGETS);
  await w('checks.json', {
    box: {
      checks: [
        { check: 'ssh', status: 'ok', message: 'reachable' },
        { check: 'env', status: 'fail', message: 'docker missing' },
      ],
      failed: 1,
      warnings: 0,
    },
  });
  await w('experiment-depth.json', {
    producer: 'train',
    valid: true,
    problems: [],
    tests: TESTS,
    statuses: [complete()],
    compare,
    aggregate_file: aggregateFile(['train-a0', 'train-a1', 'train-b0'], 0.6),
  });
  await w('experiment-lr.json', {
    producer: 'train',
    valid: true,
    problems: [],
    statuses: [running()],
    compare,
    aggregate_file: aggregateFile(['x'], 0.5),
  });
  await mkdir(path.join(project, '.acadus', 'experiments'), { recursive: true });
  await writeFile(path.join(project, '.acadus', 'experiments', 'depth.yaml'), 'producer: train\n');
  await mkdir(path.join(project, '.vscode'), { recursive: true });
  await writeFile(
    path.join(project, '.vscode', 'settings.json'),
    JSON.stringify({
      'acadus.runner.kind': 'acadus-exp',
      'acadus.runner.acadusExpExecutable': exe,
      'acadus.latex.pdfSync': 'off',
    }),
  );
  await mkdir(path.join(project, '.acadus', 'runs'), { recursive: true });
  const record = (id: string, extra: Record<string, unknown>) =>
    writeFile(
      path.join(project, '.acadus', 'runs', `${id}.json`),
      JSON.stringify({
        schema_version: 2,
        run_id: id,
        producer_id: 'train',
        runner: 'built-in',
        state_history: [],
        script: 'scripts/train.py',
        ...extra,
      }),
    );
  await record('train-bad', { state: 'failed', timestamp: '2026-11-26T11:00:00Z', exit_code: 2, duration_ms: 400, stderr_file: 'train-bad.err' });
  await writeFile(path.join(project, '.acadus', 'runs', 'train-bad.err'), 'Traceback: it failed\n');
  await record('train-nolog', { state: 'finished', timestamp: '2026-11-26T10:00:00Z', exit_code: 0, duration_ms: 900 });
  await record('train-live', { state: 'running', runner: 'acadus-exp', timestamp: '2026-11-26T12:00:00Z' });
  console.log(`PROJECT ${project}`);
}
void main();
