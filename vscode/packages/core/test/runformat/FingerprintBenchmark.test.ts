import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Producer } from '../../src/model/provenance';
import { NodeFileSystem, SystemClock } from '../../src/node';
import { FingerprintDetailsKey, registerRunFormatServices } from '../../src/runformat';
import { createTestWorkspace } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

/**
 * How long hashing the inputs of ten producers takes on a project with a large `.venv`, glob inputs and both fingerprint
 * versions (the shape that froze the tool window in the plugin). Opt-in like the Kotlin benchmark: it runs with
 * `ACADUS_BENCH=1` and prints its timings.
 */
const projects = useTempProjects();

describe.skipIf(process.env['ACADUS_BENCH'] !== '1')(
  'benchmark: a pass over a large project (RUN-20)',
  () => {
    it('hashes ten producers with glob inputs next to a venv of 5000 files', async () => {
      const project = await projects.create();
      const producers: Producer[] = [];
      for (let p = 0; p < 10; p++) {
        await mkdir(path.join(project.dir, 'scripts'), { recursive: true });
        await writeFile(path.join(project.dir, 'scripts', `p${p}.py`), `print(${p})`);
        producers.push({
          id: `p${p}`,
          script: `scripts/p${p}.py`,
          interpreter: '/nope/python',
          inputs: ['data/*.csv', `scripts/p${p}.py`],
          artifacts: [],
          args: [],
          env: {},
          tests: [],
        });
      }
      await mkdir(path.join(project.dir, 'data'));
      for (let i = 0; i < 20; i++)
        await writeFile(path.join(project.dir, 'data', `d${i}.csv`), `x\n${i}`);
      for (let pkg = 0; pkg < 100; pkg++) {
        const dir = path.join(project.dir, '.venv', 'lib', 'site-packages', `pkg${pkg}`);
        await mkdir(dir, { recursive: true });
        await Promise.all(
          Array.from({ length: 50 }, (_, f) => writeFile(path.join(dir, `m${f}.py`), `x=${f}`)),
        );
      }
      const { workspace } = createTestWorkspace({
        root: project.dir,
        platform: { fs: new NodeFileSystem(), clock: new SystemClock() },
        registrations: [registerRunFormatServices],
      });
      const service = workspace.get(FingerprintDetailsKey);
      const pass = () =>
        service.inPass(async () => {
          const hashes: string[] = [];
          for (const producer of producers)
            hashes.push(await service.inputsHash(producer), await service.inputsHashV1(producer));
          return hashes;
        });
      const first = await pass();
      const runs = 5;
      const start = performance.now();
      let last: string[] = [];
      for (let i = 0; i < runs; i++) last = await pass();
      const perPassMs = (performance.now() - start) / runs;
      console.log(
        `ACADUS_BENCH inputs hashes: ${perPassMs.toFixed(1)} ms per pass (10 producers, 5000 files in .venv)`,
      );
      expect(last).toEqual(first);
      expect(perPassMs).toBeLessThan(5000);
    }, 120_000);
  },
);
