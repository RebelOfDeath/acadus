import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FileSystem } from '../../src/contracts/fs';
import { NodeFileSystem, SystemClock } from '../../src/node';
import { useTempProjects } from '../../src/testing/vitest';
import { provenanceProject, recordFingerprint } from '../support/projects';

/**
 * How long a full staleness pass takes on a project with a large `.venv`, glob inputs and version 1
 * fingerprints (the shape that froze the PyCharm tool window). Kotlin: `StalenessBenchmarkTest`, which ran only
 * with `ACADUS_BENCH=1`. This one always runs, with budgets generous enough for a loaded CI machine, so a
 * pass that walks the project once per artifact (the old behaviour) fails it; `ACADUS_BENCH=1` also prints the
 * timings.
 *
 * The shape: 10 producers, 20 artifacts, 20 CSV inputs matched by one glob, 5000 files in `.venv`.
 * Recorded: Kotlin (`allStale`, per pass, PyCharm, version 1 fingerprints) took tens of milliseconds once warm;
 * the figure for this port is printed with ACADUS_BENCH=1 and kept in `PORT_NOTES.md`.
 */

const PRODUCERS = 10;
const VENV_PACKAGES = 100;
const FILES_PER_PACKAGE = 50;
/** Budgets in milliseconds: the first pass hashes everything, later ones read the caches. */
const COLD_BUDGET_MS = 3000;
const WARM_BUDGET_MS = 500;

const projects = useTempProjects();

/** A file system that counts `readDir` calls, one per folder a walk visits. */
class CountingFileSystem extends NodeFileSystem implements FileSystem {
  readDirCalls = 0;
  override async readDir(dir: string) {
    this.readDirCalls++;
    return super.readDir(dir);
  }
}

async function buildProject(dir: string): Promise<void> {
  const manifest = [
    'version: 1',
    'producers:',
    ...Array.from({ length: PRODUCERS }, (_, p) => [
      `  - id: p${p}`,
      `    script: scripts/p${p}.py`,
      `    inputs: ["data/*.csv", scripts/p${p}.py]`,
      '    artifacts:',
      `      - id: fig${p}`,
      '        kind: figure',
      `        path: figures/fig${p}.png`,
      `      - id: val${p}`,
      '        kind: value',
      `        path: results/m${p}.json`,
      '        selector: $.accuracy',
      '        format: ".2%"',
    ]).flat(),
    '',
  ].join('\n');
  await mkdir(path.join(dir, '.acadus'), { recursive: true });
  await writeFile(path.join(dir, '.acadus', 'manifest.yaml'), manifest);
  for (const folder of ['scripts', 'figures', 'results', 'data']) {
    await mkdir(path.join(dir, folder), { recursive: true });
  }
  for (let p = 0; p < PRODUCERS; p++) {
    await writeFile(path.join(dir, 'scripts', `p${p}.py`), `print(${p})`);
    await writeFile(path.join(dir, 'figures', `fig${p}.png`), `img${p}`);
    await writeFile(path.join(dir, 'results', `m${p}.json`), `{"accuracy": 0.9${p}}`);
  }
  for (let i = 0; i < 20; i++) await writeFile(path.join(dir, 'data', `d${i}.csv`), `x\n${i}`);
  for (let pkg = 0; pkg < VENV_PACKAGES; pkg++) {
    const folder = path.join(dir, '.venv', 'lib', 'site-packages', `pkg${pkg}`);
    await mkdir(folder, { recursive: true });
    await Promise.all(
      Array.from({ length: FILES_PER_PACKAGE }, (_, f) =>
        writeFile(path.join(folder, `m${f}.py`), `x=${f}`),
      ),
    );
  }
}

describe('benchmark: a staleness pass over a 5000-file project', () => {
  it('walks the project once per pass and stays within the budget', async () => {
    const temp = await projects.create();
    await buildProject(temp.dir);
    const fs = new CountingFileSystem();
    const project = provenanceProject(
      {},
      { root: temp.dir, platform: { fs, clock: new SystemClock() } },
    );
    await project.graph.rebuild();
    // Fingerprints at version 1, as a project fingerprinted by the PyCharm plugin has.
    for (const producer of project.graph.graph().producers) {
      await recordFingerprint(project, producer, {
        inputsHash: await project.fingerprints.inputsHashV1(producer),
        outputsHash: {},
        fingerprintVersion: 1,
      });
    }

    const cold = performance.now();
    const first = await project.detector.allStale();
    const coldMs = performance.now() - cold;
    expect(first.some((s) => s.reason === 'INPUT_CHANGED')).toBe(false);

    const runs = 5;
    fs.readDirCalls = 0;
    const warm = performance.now();
    for (let i = 0; i < runs; i++) await project.detector.allStale();
    const warmMs = (performance.now() - warm) / runs;
    // The folders of the project: the root, `.acadus`, four plain folders, `.venv`, `lib`, `site-packages`, the packages.
    const foldersPerWalk = 1 + 5 + 3 + VENV_PACKAGES;
    const walksPerPass = fs.readDirCalls / runs;
    if (process.env['ACADUS_BENCH'] === '1') {
      console.log(
        `ACADUS_BENCH allStale: cold ${coldMs.toFixed(1)} ms, warm ${warmMs.toFixed(1)} ms per pass ` +
          `(${PRODUCERS * 2} artifacts, ${VENV_PACKAGES * FILES_PER_PACKAGE} files in .venv, ` +
          `${walksPerPass} folders listed per pass)`,
      );
    }

    // One walk per pass: every folder is listed once, not once per artifact (20) or per signature (2).
    expect(walksPerPass).toBeLessThanOrEqual(foldersPerWalk);
    expect((await project.detector.allStale()).some((s) => s.reason === 'INPUT_CHANGED')).toBe(
      false,
    );
    expect(coldMs).toBeLessThan(COLD_BUDGET_MS);
    expect(warmMs).toBeLessThan(WARM_BUDGET_MS);
  }, 120_000);

  it('recomputes only the producers of a changed file without walking the project for unrelated paths', async () => {
    const temp = await projects.create();
    await buildProject(temp.dir);
    const fs = new CountingFileSystem();
    const project = provenanceProject(
      {},
      { root: temp.dir, platform: { fs, clock: new SystemClock() } },
    );
    await project.graph.rebuild();
    await project.detector.recomputeAll();

    fs.readDirCalls = 0;
    const unrelated = await project.detector.recomputeAfterChange(new Set(['notes/todo.md']));
    expect(unrelated).toEqual([]);
    expect(fs.readDirCalls).toBe(0);

    const own = await project.detector.recomputeAfterChange(new Set(['scripts/p3.py']));
    expect(own.map((s) => s.artifactId).sort()).toEqual(['fig3', 'val3']);
  }, 120_000);
});
