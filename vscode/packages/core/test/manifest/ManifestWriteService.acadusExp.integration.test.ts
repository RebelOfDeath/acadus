import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { fixturePath } from '@acadus/test-fixtures';
import { ManifestWriteServiceKey } from '../../src/contracts/services';
import { NodeFileSystem } from '../../src/node';
import { parseManifestYaml } from '../../src/manifest';
import { useTempProjects } from '../../src/testing/vitest';
import { provenanceProject } from '../support/projects';

/**
 * Opt-in: a manifest written by the TypeScript writer is read by acadus-exp the same way as by this port of
 * the plugin's parser. Skips when `acadus-exp` is not on the PATH. Run it with
 * `npm run test:tools -- ManifestWriteService`.
 */

const run = promisify(execFile);

async function acadusExpAvailable(): Promise<boolean> {
  try {
    await run('acadus-exp', ['--version']);
    return true;
  } catch {
    return false;
  }
}

const available = await acadusExpAvailable();
const projects = useTempProjects();

interface Check {
  producers: string[];
  problems: unknown[];
  version: unknown;
}

async function check(dir: string): Promise<Check> {
  try {
    const { stdout } = await run('acadus-exp', ['--project', dir, '-q', 'manifest', 'check']);
    return JSON.parse(stdout.trim().split('\n').pop() ?? '{}') as Check;
  } catch (error) {
    // `manifest check` exits non-zero when there are errors and still prints its result.
    const out = (error as { stdout?: string }).stdout ?? '{}';
    return JSON.parse(out.trim().split('\n').pop() ?? '{}') as Check;
  }
}

describe.skipIf(!available)('a manifest the writer wrote, read by acadus-exp', () => {
  it('lists the same producers and reports the same problems as the parser of the plugin', async () => {
    const iris = await readFile(
      fixturePath('plugin-examples', 'iris-classification', '.acadus', 'manifest.yaml'),
      'utf8',
    );
    const temp = await projects.create(undefined, { files: { '.acadus/manifest.yaml': iris } });
    const project = provenanceProject(
      {},
      { root: temp.dir, platform: { fs: new NodeFileSystem() } },
    );
    const writer = project.workspace.get(ManifestWriteServiceKey);

    await writer.declareArtifact({
      script: 'scripts/train.py',
      producerId: 'train',
      artifact: {
        id: 'auc',
        kind: 'value',
        path: 'results/metrics.json',
        selector: '$.auc',
        format: '%d',
      },
    });
    await writer.declareArtifact({
      script: 'scripts/extra.py',
      artifact: { id: 'fig_extra', kind: 'figure', path: 'figures/extra.pdf' },
      extraInputs: ['data/iris.csv'],
    });
    await writer.declareArtifact({
      script: 'scripts/train.py',
      producerId: 'train',
      artifact: { id: 'auc', kind: 'value', path: 'results/metrics.json', selector: '$.auc' },
    });

    const text = await readFile(temp.resolve('.acadus/manifest.yaml'), 'utf8');
    const ours = parseManifestYaml(text, 'manifest.yaml');
    const theirs = await check(temp.dir);
    expect(theirs.producers).toEqual(ours.producers.map((p) => p.id));
    expect(theirs.problems).toEqual(ours.problems);
    expect(theirs.version).toBe(1);
  });

  it('reads a version 2 manifest the writer raised and extended', async () => {
    const temp = await projects.create(undefined, {
      files: { '.acadus/manifest.yaml': 'version: 1\n# notes\nproducers: []\n' },
    });
    const project = provenanceProject(
      {},
      { root: temp.dir, platform: { fs: new NodeFileSystem() } },
    );
    const writer = project.workspace.get(ManifestWriteServiceKey);
    await writer.declareExperimentValue({
      producerId: 'sweep_summary',
      runBlock: { kind: 'command', argv: ['acadus-exp', 'experiment', 'aggregate', 'sweep'] },
      inputs: [],
      artifact: {
        id: 'sweep_acc',
        kind: 'value',
        path: '.acadus/experiments/sweep/aggregate.json',
        selector: '$.by_id.a.acc.mean',
      },
    });
    const text = await readFile(temp.resolve('.acadus/manifest.yaml'), 'utf8');
    expect(text).toContain('# notes');
    const theirs = await check(temp.dir);
    expect(theirs.version).toBe(2);
    expect(theirs.producers).toEqual(['sweep_summary']);
    expect(theirs.problems).toEqual([]);
  });
});
