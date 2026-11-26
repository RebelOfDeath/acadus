import { chmod, copyFile, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fixturePath } from '@acadus/test-fixtures';

/**
 * The scripted acadus-exp of `packages/test-fixtures/fixtures/fake-acadus-exp/` copied into a scratch folder, so that a
 * test can set its scenarios (files next to the script) and read every call it received. Port of the plugin's
 * `FakeAcadusExp`. See the header of the script for the files that steer it. The script is Python 3 with a shebang, so
 * these tests run on Linux and macOS.
 */
export class FakeAcadusExp {
  private constructor(
    readonly dir: string,
    readonly executable: string,
  ) {}

  static async create(): Promise<FakeAcadusExp> {
    const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'fake-acadus-exp-')));
    const executable = path.join(dir, 'acadus-exp');
    await copyFile(fixturePath('fake-acadus-exp', 'acadus-exp'), executable);
    await chmod(executable, 0o755);
    return new FakeAcadusExp(dir, executable);
  }

  /** Every call as its argument list, oldest first. */
  async calls(): Promise<string[][]> {
    let text: string;
    try {
      text = await readFile(path.join(this.dir, 'calls.log'), 'utf8');
    } catch {
      return [];
    }
    return text
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as string[]);
  }

  /** The calls whose command (among the first three arguments after `-q`) is `command`. */
  async callsTo(command: string): Promise<string[][]> {
    return (await this.calls()).filter((call) =>
      call
        .filter((a) => a !== '-q')
        .slice(0, 3)
        .includes(command),
    );
  }

  private write(name: string, text: string): Promise<void> {
    return writeFile(path.join(this.dir, name), text);
  }

  scenario(producer: string, json: string | object): Promise<void> {
    return this.write(
      `scenario-${producer}.json`,
      typeof json === 'string' ? json : JSON.stringify(json),
    );
  }

  runFailure(reason: string, code: string): Promise<void> {
    return this.write('run-failure.json', JSON.stringify({ reason, code }));
  }

  /** The next `count` `status RUN` calls fail with `code` (a connection failure) before status answers again. */
  statusFailures(count: number, code: string): Promise<void> {
    return this.write('status-failures', `${count} ${code}`);
  }

  /** `runs --active` becomes a usage error, as in an acadus-exp from before it had the flag. */
  withoutRunsActive(): Promise<void> {
    return this.write('no-runs-active', '');
  }

  /** Defines experiment `id` for the `experiment` commands; `json` is a scenario from `ExperimentFixtures`. */
  experiment(id: string, json: string | object): Promise<void> {
    return this.write(
      `experiment-${id}.json`,
      typeof json === 'string' ? json : JSON.stringify(json),
    );
  }

  mode(mode: string): Promise<void> {
    return this.write('mode', mode);
  }

  targets(json: string | object): Promise<void> {
    return this.write('targets.json', typeof json === 'string' ? json : JSON.stringify(json));
  }

  checks(json: string | object): Promise<void> {
    return this.write('checks.json', typeof json === 'string' ? json : JSON.stringify(json));
  }

  async cleanUp(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true });
  }
}

/** Targets as `acadus-exp targets list` prints them, for a laptop (default), a gpu box over ssh, and a broken one. */
export const THREE_TARGETS = {
  status: 'success',
  default: 'laptop',
  layers: [],
  problems: [],
  errors: 1,
  warnings: 0,
  targets: [
    {
      name: 'laptop',
      valid: true,
      default: true,
      layers: {},
      problems: [],
      summary: { host: 'local', scheduler: 'direct', env: 'venv' },
    },
    {
      name: 'box',
      valid: true,
      default: false,
      layers: {},
      problems: [],
      summary: { host: 'gpu-box', scheduler: 'direct', env: 'docker' },
    },
    {
      name: 'bad',
      valid: false,
      default: false,
      layers: {},
      summary: { host: 'weird', scheduler: 'direct', env: 'bare' },
      problems: [
        { severity: 'error', message: "unknown host 'weird'", scope: 'bad', field: 'host' },
      ],
    },
  ],
};
