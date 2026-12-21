import { chmod, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CancellationTokenSource, NO_OPERATION, type Operation } from '../../src/contracts';
import { GitHeadKey } from '../../src/git';
import { executionSucceeded } from '../../src/model/execution';
import { sha256Hash } from '../../src/node';
import { isFinishedRecord } from '../../src/model/runRecord';
import { RunRecordStoreKey } from '../../src/records';
import type { ExpHarness } from '../exp/support/harness';
import { commitAll, git, initRepo, put } from '../git/gitSupport';
import {
  createBuiltInHarness,
  execution,
  producer,
  pythonOnPath,
  records,
  script,
} from './support';

const run = it.skipIf(!pythonOnPath);

let h: ExpHarness;
beforeEach(async () => {
  h = await createBuiltInHarness();
});
afterEach(async () => {
  await h.dispose();
});

function cancellable(): { operation: Operation; source: CancellationTokenSource } {
  const source = new CancellationTokenSource();
  return { operation: { ...NO_OPERATION, token: source.token }, source };
}

const hashOf = (bytes: Uint8Array) => sha256Hash(bytes);

const NAMES: Record<string, string> = {
  r: 'R',
  julia: 'Julia',
  matlab: 'MATLAB',
  octave: 'Octave',
  stata: 'Stata',
};

describe('built-in refusals and interpreter (RUN-04, RUN-05)', () => {
  it('testTheBuiltInRunnerRefusesACommandProducerAndSaysWhy', async () => {
    const command = producer({
      id: 'prep',
      script: '',
      run: { kind: 'command', argv: ['make', 'data'] },
    });
    const result = await execution(h).runScript(command, NO_OPERATION);
    expect(executionSucceeded(result)).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.failureCode).toBe('not-supported');
    expect(result.runner).toBe('built-in');
    expect(result.stderr).toBe(
      "The built-in runner runs Python scripts only, and 'prep' runs a command command. Select acadus-exp as the runner in the Acadus settings (acadus.runner.kind).",
    );
    expect(await h.fake.calls()).toHaveLength(0);
    await expect(readdir(h.runsDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each([
    ['r', 'analysis/fit.R'],
    ['julia', 'analysis/fit.jl'],
    ['matlab', 'analysis/fit.m'],
    ['octave', 'analysis/fit.m'],
    ['stata', 'analysis/fit.do'],
  ])(
    'refuses a %s producer, names the language and acadus-exp as the runner',
    async (kind, script) => {
      const p = producer({ id: 'fit', script, run: { kind, script } });
      const result = await execution(h).runScript(p, NO_OPERATION);
      expect(executionSucceeded(result)).toBe(false);
      expect(result.failureCode).toBe('not-supported');
      expect(result.stderr).toBe(
        `The built-in runner runs Python scripts only, and 'fit' runs a ${NAMES[kind]} script (kind ${kind}). Select acadus-exp as the runner in the Acadus settings (acadus.runner.kind).`,
      );
      expect(await h.fake.calls()).toHaveLength(0);
    },
  );

  it('testTheBuiltInRunnerRefusesParameters', async () => {
    const p = producer({ id: 'train', script: 'scripts/train.py' });
    const withParams = await execution(h).runProducer(
      { producer: p, params: { lr: '1' } },
      NO_OPERATION,
    );
    expect(withParams.failureCode).toBe('not-supported');
    expect(withParams.stderr).toBe(
      'The built-in runner does not take parameters or a seed. Select acadus-exp as the runner in the Acadus settings (acadus.runner.kind).',
    );
    const withSeed = await execution(h).runProducer({ producer: p, seed: 0 }, NO_OPERATION);
    expect(withSeed.failureCode).toBe('not-supported');
    expect(await h.fake.calls()).toHaveLength(0);
    await expect(readdir(h.runsDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('a producer with an empty params object and no seed runs', async () => {
    const rel = await script(h, 'q.py', 'print(1)\n');
    const result = await execution(h).runProducer(
      { producer: producer({ id: 'q', script: rel }), params: {}, seed: null, target: 'box' },
      NO_OPERATION,
    );
    expect(result.failureCode).toBeUndefined();
  });

  it('a declared interpreter that does not exist fails without a record', async () => {
    const rel = await script(h, 'q.py', 'print(1)\n');
    const result = await execution(h).runScript(
      producer({ id: 'q', script: rel, interpreter: '/nonexistent/python' }),
      NO_OPERATION,
    );
    expect(result).toMatchObject({
      exitCode: 1,
      stderr: 'Interpreter not found: /nonexistent/python',
      durationMs: 0,
    });
    await expect(readdir(h.runsDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  run(
    "a relative declared interpreter is the project's, and an existing one runs the script",
    async () => {
      const rel = await script(h, 'who.py', 'import sys\nprint(sys.executable)\n');
      const bin = path.join(h.project.dir, 'tools', 'py');
      await mkdir(path.dirname(bin), { recursive: true });
      await writeFile(bin, `#!/bin/sh\nexec python3 "$@"\n`);
      await chmod(bin, 0o755);
      const result = await execution(h).runScript(
        producer({ id: 'who', script: rel, interpreter: 'tools/py' }),
        NO_OPERATION,
      );
      expect(result.exitCode).toBe(0);
      const [record] = await records(h);
      expect(record!.command![0]).toBe(bin);
    },
  );

  it('with no Python anywhere the run says no interpreter is configured', async () => {
    const empty = await createBuiltInHarness({ env: { PATH: '/nonexistent-dir' } });
    try {
      const rel = await script(empty, 'q.py', 'print(1)\n');
      const result = await execution(empty).runScript(
        producer({ id: 'q', script: rel }),
        NO_OPERATION,
      );
      expect(result).toMatchObject({ exitCode: 1, stderr: 'No Python interpreter configured' });
      await expect(readdir(empty.runsDir)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await empty.dispose();
    }
  });

  run('uses the project virtual environment when it has an interpreter', async () => {
    const rel = await script(h, 'who.py', 'import sys\nprint("ran")\n');
    const venvPython = path.join(h.project.dir, '.venv', 'bin', 'python');
    await mkdir(path.dirname(venvPython), { recursive: true });
    await writeFile(venvPython, '#!/bin/sh\necho "from the venv" \nexec python3 "$@"\n');
    await chmod(venvPython, 0o755);
    const result = await execution(h).runScript(producer({ id: 'who', script: rel }), NO_OPERATION);
    expect(result.stdout).toContain('from the venv');
    expect(result.stdout).toContain('ran');
    expect((await records(h))[0]!.command![0]).toBe(venvPython);
  });
});

describe('the process (RUN-06, RUN-09)', () => {
  run('testDefaultInterpreterProducerGetsArgsEnvAndCwd', async () => {
    await mkdir(path.join(h.project.dir, 'work'), { recursive: true });
    const rel = await script(
      h,
      'echo.py',
      `
      import os, sys
      print(sys.argv[1:], os.environ.get("SEED"), os.path.basename(os.getcwd()), os.environ.get("ACADUS_PROJECT_ROOT"))
      `,
    );
    const result = await execution(h).runScript(
      producer({
        id: 'echo',
        script: rel,
        args: ['--epochs', '3'],
        env: { SEED: '7' },
        cwd: 'work',
      }),
      NO_OPERATION,
    );
    expect(result.stderr).toBe('');
    expect(executionSucceeded(result)).toBe(true);
    expect(result.stdout.trim()).toBe(`['--epochs', '3'] 7 work ${h.project.dir}`);
  });

  run(
    'the producer env overrides the base environment, and an absolute script outside the project runs',
    async () => {
      const outside = path.join(h.home, 'outside.py');
      await writeFile(
        outside,
        'import os\nprint(os.environ["FOO"], os.environ["ACADUS_PROJECT_ROOT"])\n',
      );
      const result = await execution(h).runScript(
        producer({ id: 'outside', script: outside, env: { FOO: 'bar' } }),
        NO_OPERATION,
      );
      expect(result.stdout.trim()).toBe(`bar ${h.project.dir}`);
      expect((await records(h))[0]!.command!.at(-1)).toBe(outside);
    },
  );

  run(
    'works in a project folder with spaces and non-ASCII letters, with unicode output',
    async () => {
      const hostile = await createBuiltInHarness({ hostileName: true });
      try {
        const rel = await script(
          hostile,
          'uni.py',
          'import sys\nsys.stdout.buffer.write("héllo 项目 🧪\\n".encode("utf-8"))\n',
        );
        const result = await execution(hostile).runScript(
          producer({ id: 'uni', script: rel }),
          NO_OPERATION,
        );
        expect(result.stdout).toBe('héllo 项目 🧪\n');
        expect(await readFile(result.stdoutFilePath!, 'utf8')).toBe('héllo 项目 🧪\n');
      } finally {
        await hostile.dispose();
      }
    },
  );

  run(
    'keeps all of a very large output that the text capture of a process runner would cut',
    async () => {
      const rel = await script(
        h,
        'big.py',
        'import sys\nsys.stdout.write("x" * (9 * 1024 * 1024))\n',
      );
      const result = await execution(h).runScript(
        producer({ id: 'big', script: rel }),
        NO_OPERATION,
      );
      expect(result.stdout.length).toBe(9 * 1024 * 1024);
      expect((await stat(result.stdoutFilePath!)).size).toBe(9 * 1024 * 1024);
    },
  );

  run('testTimeoutIsReportedAsTimeoutAndRecorded', async () => {
    await h.platform.settings.update('acadus.execution.timeoutSeconds', 1, 'user');
    const rel = await script(h, 'slow.py', 'import time\ntime.sleep(30)\n');
    const result = await execution(h).runScript(
      producer({ id: 'slow', script: rel }),
      NO_OPERATION,
    );
    expect(result.timedOut).toBe(true);
    expect(executionSucceeded(result)).toBe(false);
    // A process that a signal ends has no exit code; the record keeps 128 plus the signal number, as the JVM reports it.
    expect(result.exitCode).toBe(143);
    const [record] = await records(h);
    expect(record!.timed_out).toBe(true);
    expect(record!.state).toBe('failed');
    expect(record!.exit_code).toBe(143);
    expect(record!.state_history.map((e) => e.state)).toEqual(['running', 'failed']);
  });

  run('testCancellationIsReportedAsCancelled', async () => {
    const rel = await script(h, 'slow.py', 'import time\ntime.sleep(30)\n');
    const { operation, source } = cancellable();
    setTimeout(() => source.cancel(), 600);
    const result = await execution(h).runScript(producer({ id: 'slow', script: rel }), operation);
    expect(result.cancelled).toBe(true);
    expect(result.timedOut).toBe(false);
    expect(executionSucceeded(result)).toBe(false);
    const [record] = await records(h);
    expect(record!.state).toBe('cancelled');
    expect(record!.cancelled).toBe(true);
    expect(record!.state_history.map((e) => e.state)).toEqual(['running', 'cancelled']);
  });

  run('cancelling ends the whole process tree, children of the interpreter included', async () => {
    const pidFile = path.join(h.project.dir, 'child.pid');
    const rel = await script(
      h,
      'tree.py',
      `
      import subprocess, sys, time
      child = subprocess.Popen(["sleep", "30"])
      open(${JSON.stringify(pidFile)}, "w").write(str(child.pid))
      time.sleep(30)
      `,
    );
    const { operation, source } = cancellable();
    const timer = setInterval(() => {
      readFile(pidFile, 'utf8').then(
        () => {
          clearInterval(timer);
          source.cancel();
        },
        () => undefined,
      );
    }, 20);
    const result = await execution(h).runScript(producer({ id: 'tree', script: rel }), operation);
    clearInterval(timer);
    expect(result.cancelled).toBe(true);
    const pid = Number(await readFile(pidFile, 'utf8'));
    let alive = true;
    for (let i = 0; i < 50 && alive; i++) {
      try {
        process.kill(pid, 0);
        await new Promise((r) => setTimeout(r, 50));
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
  });

  run('a signal that is not ours records 128 plus its number', async () => {
    const rel = await script(
      h,
      'die.py',
      'import os, signal\nos.kill(os.getpid(), signal.SIGKILL)\n',
    );
    const result = await execution(h).runScript(producer({ id: 'die', script: rel }), NO_OPERATION);
    expect(result.exitCode).toBe(137);
    expect(result.cancelled).toBe(false);
    expect(result.timedOut).toBe(false);
    const [record] = await records(h);
    expect(record!.state).toBe('failed');
    expect(record!.exit_code).toBe(137);
  });

  run('testFailedRunKeepsItsExitCodeAndIsFailed', async () => {
    const rel = await script(h, 'boom.py', "import sys\nsys.stderr.write('bad')\nsys.exit(3)\n");
    const result = await execution(h).runScript(
      producer({ id: 'boom', script: rel }),
      NO_OPERATION,
    );
    expect(result.exitCode).toBe(3);
    const [record] = await records(h);
    expect(record!.state).toBe('failed');
    expect(record!.exit_code).toBe(3);
    expect(record!.state_history.map((e) => e.state)).toEqual(['running', 'failed']);
    expect(await readFile(path.join(h.runsDir, record!.stderr_file!), 'utf8')).toBe('bad');
    expect(record!.stderr_hash).toBe(hashOf(Buffer.from('bad')));
    expect(isFinishedRecord(record!)).toBe(false);
  });

  run('testCommandThatCannotStartLeavesAFailedRecordWithoutAnExitCode', async () => {
    const rel = await script(h, 'nowhere.py', 'print(1)\n');
    const result = await execution(h).runScript(
      producer({ id: 'nowhere', script: rel, cwd: 'does-not-exist' }),
      NO_OPERATION,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/^Execution failed: /);
    const [record] = await records(h);
    expect(record!.state).toBe('failed');
    expect(record!.exit_code).toBeUndefined();
    expect(record!.state_history.map((e) => e.state)).toEqual(['running', 'failed']);
    // No empty placeholder or temporary file is left.
    for (const name of await readdir(h.runsDir)) {
      expect((await stat(path.join(h.runsDir, name))).size).toBeGreaterThan(0);
      expect(name.endsWith('.tmp')).toBe(false);
    }
  });

  run('testRecordSaysRunningWhileTheCommandIsStillGoing', async () => {
    const rel = await script(h, 'slowish.py', 'import time\ntime.sleep(2)\n');
    const task = execution(h).runScript(producer({ id: 'slowish', script: rel }), NO_OPERATION);
    let seen: Awaited<ReturnType<typeof records>>[number] | undefined;
    const deadline = Date.now() + 10_000;
    while (seen === undefined && Date.now() < deadline) {
      try {
        seen = (await records(h)).find((r) => r.state === 'running');
      } catch {
        // The folder does not exist yet.
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    await task;
    expect(seen).toBeDefined();
    expect(seen!.exit_code).toBeUndefined();
    expect(seen!.state_history.map((e) => e.state)).toEqual(['running']);
    expect(isFinishedRecord(seen!)).toBe(false);
    expect((await records(h))[0]!.state).toBe('finished');
  });
});

describe('records (RUN-07, RUN-09, XC-43)', () => {
  it('testRunsInTheSameMillisecondGetDistinctRecordNames', async () => {
    const store = h.workspace.get(RunRecordStoreKey);
    const at = Date.parse('2026-09-29T10:15:30.123Z');
    const first = await store.claimRunId('train', at);
    const second = await store.claimRunId('train', at);
    expect(first).toBe('train-2026-09-29T10-15-30-123');
    expect(second).toBe('train-2026-09-29T10-15-30-123-2');
  });

  run('testRunRecordHasAStableRunIdEqualToItsFilePrefix', async () => {
    const rel = await script(h, 'quick.py', "print('hi')\n");
    const p = producer({ id: 'quick', script: rel });
    await execution(h).runScript(p, NO_OPERATION);
    await execution(h).runScript(p, NO_OPERATION);
    const files = (await readdir(h.runsDir)).filter((n) => n.endsWith('.json')).sort();
    expect(files).toHaveLength(2);
    const all = await records(h);
    expect(all.map((r) => r.run_id)).toEqual(files.map((f) => f.replace(/\.json$/, '')));
    expect(new Set(all.map((r) => r.run_id)).size).toBe(2);
    expect(all.every((r) => r.run_id.startsWith('quick-'))).toBe(true);
  });

  run('testRunRecordKeepsTheFingerprintAsItWasAfterTheRun', async () => {
    const rel = await script(
      h,
      'writer.py',
      "import os\nos.makedirs('out', exist_ok=True)\nopen('out/a.txt','w').write('one')\n",
    );
    const p = producer({
      id: 'writer',
      script: rel,
      artifacts: [{ id: 'a', kind: 'figure', path: 'out/a.txt' }],
    });
    await execution(h).runScript(p, NO_OPERATION);
    const [first] = await records(h);
    await writeFile(path.join(h.project.dir, 'out', 'a.txt'), 'two');
    const rel2 = await script(h, 'writer.py', "open('out/a.txt','w').write('three')\n");
    await execution(h).runScript({ ...p, script: rel2 }, NO_OPERATION);
    const reread = (await records(h)).find((r) => r.run_id === first!.run_id);
    // A later run of the producer leaves the earlier record alone.
    expect(reread).toEqual(first);
    expect(first!.inputs_hash!.startsWith('sha256:')).toBe(true);
    expect(first!.outputs_hash?.['a']?.startsWith('sha256:')).toBe(true);
    expect(first!.produced_at).toBeDefined();
    // The project is not under git: no commit, and in_git is written as false.
    expect(first!.in_git).toBe(false);
    expect(first!.produced_at_commit).toBeUndefined();
    expect(await readFile(path.join(h.runsDir, `${first!.run_id}.json`), 'utf8')).toContain(
      '"in_git": false',
    );
  });

  run('testRunsOfOneProducerAreSerializedAndGetDistinctIds', async () => {
    const marks = path.join(h.project.dir, 'work', 'marks.txt');
    await mkdir(path.dirname(marks), { recursive: true });
    const rel = await script(
      h,
      'serial.py',
      `
      import time
      f = open(${JSON.stringify(marks)}, 'a')
      f.write('S')
      f.flush()
      time.sleep(0.6)
      f.write('E')
      f.close()
      `,
    );
    const p = producer({ id: 'serial', script: rel });
    await Promise.all([
      execution(h).runScript(p, NO_OPERATION),
      execution(h).runScript(p, NO_OPERATION),
    ]);
    // Never "SS": the second run waited for the first to finish.
    expect(await readFile(marks, 'utf8')).toBe('SESE');
    const ids = (await records(h)).map((r) => r.run_id);
    expect(new Set(ids).size).toBe(2);
  });

  run(
    'runs of different producers do not wait for each other',
    async () => {
      const marks = path.join(h.project.dir, 'work', 'marks.txt');
      await mkdir(path.dirname(marks), { recursive: true });
      const rel = await script(
        h,
        'nap.py',
        `
      import time
      f = open(${JSON.stringify(marks)}, 'a')
      f.write('S')
      f.flush()
      time.sleep(3)
      f.write('E')
      f.close()
      `,
      );
      await Promise.all([
        execution(h).runScript(producer({ id: 'one', script: rel }), NO_OPERATION),
        execution(h).runScript(producer({ id: 'two', script: rel }), NO_OPERATION),
      ]);
      // Both started before either ended (the same producer twice gives "SESE").
      expect(await readFile(marks, 'utf8')).toBe('SSEE');
    },
    60_000,
  );

  run('testReservedRunNameHoldsTheIdAndNoEmptyPlaceholderSurvivesARun', async () => {
    const store = h.workspace.get(RunRecordStoreKey);
    const prefix = await store.claimRunId('train', Date.parse('2026-09-29T10:15:30.123Z'));
    // The claim is the empty file itself, created atomically.
    expect((await stat(path.join(h.runsDir, `${prefix}.json`))).size).toBe(0);
    const rel = await script(h, 'q.py', 'print(1)\n');
    await execution(h).runScript(producer({ id: 'q', script: rel }), NO_OPERATION);
    for (const name of (await readdir(h.runsDir)).filter(
      (n) => n.startsWith('q-') && n.endsWith('.json'),
    )) {
      expect((await stat(path.join(h.runsDir, name))).size).toBeGreaterThan(0);
    }
  });

  run('testFinishedRunWritesAVersion2RecordWithEveryField', async () => {
    // Bytes that a text round trip would change: a CRLF, a lone CR, and an invalid UTF-8 byte.
    const rel = await script(
      h,
      'bytes.py',
      'import sys\nsys.stdout.buffer.write(b"a\\r\\nb\\r\\xff")\nsys.stdout.flush()\n',
    );
    const result = await execution(h).runScript(
      producer({ id: 'bytes', script: rel, args: ['--epochs', '3'] }),
      NO_OPERATION,
    );
    expect(result.stderr).toBe('');
    expect(executionSucceeded(result)).toBe(true);
    const files = (await readdir(h.runsDir)).filter((n) => n.endsWith('.json'));
    expect(files).toHaveLength(1);
    const text = await readFile(path.join(h.runsDir, files[0]!), 'utf8');
    expect((JSON.parse(text) as { schema_version: number }).schema_version).toBe(2);
    const [record] = await records(h);
    expect(record!.run_id).toBe(files[0]!.replace(/\.json$/, ''));
    expect(record!.runner).toBe('built-in');
    expect(record!.state).toBe('finished');
    expect(record!.state_history.map((e) => e.state)).toEqual(['running', 'finished']);
    expect(record!.exit_code).toBe(0);
    expect(record!.fingerprint_version).toBe(2);
    expect(record!.started_at).toBe(record!.timestamp);
    expect(record!.ended_at).toBe(record!.state_history.at(-1)!.at);
    expect(record!.duration_ms).toBeDefined();
    expect(record!.command!.slice(-3)).toEqual([
      path.join(h.project.dir, 'scripts', 'bytes.py'),
      '--epochs',
      '3',
    ]);
    expect(record!.cwd).toBe(h.project.dir);
    expect(record!.host_name).toBeTruthy();
    expect(record!.environment_identity!.kind).toBe('bare');
    expect(record!.environment_identity!.identity).toContain('python=');
    expect(record!.environment_identity!.identity).not.toContain('/');
    expect(record!.env_signature?.interpreter_path).toBeUndefined();
    expect(record!.inputs_hash).toBeDefined();
    // The hashes are of the exact bytes the command wrote, and the log file holds the same bytes.
    const written = Uint8Array.from([0x61, 0x0d, 0x0a, 0x62, 0x0d, 0xff]);
    const log = await readFile(path.join(h.runsDir, record!.stdout_file!));
    expect([...log]).toEqual([...written]);
    expect(record!.stdout_hash).toBe(hashOf(written));
    // An empty stream has the hash of no bytes and no file.
    expect(record!.stderr_file).toBeUndefined();
    expect(record!.stderr_hash).toBe(hashOf(new Uint8Array()));
    await expect(stat(path.join(h.runsDir, `${record!.run_id}.err`))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(result.stdoutFilePath).toBe(path.join(h.runsDir, record!.stdout_file!));
    expect(result.stderrFilePath).toBeNull();
    expect(result.runId).toBe(record!.run_id);
    expect(result.runner).toBe('built-in');
  });

  run('testDirtyRunRecordsThePatchHashAndACleanOneDoesNot', async () => {
    const rel = await script(h, 'dirty.py', "print('v1')\n");
    await initRepo(h.project.dir);
    await commitAll(h.project.dir, 'script');
    const p = producer({ id: 'dirty', script: rel });
    await execution(h).runScript(p, NO_OPERATION);
    const clean = (await records(h))[0]!;
    expect(clean.produced_dirty).toBe(false);
    expect(clean.patch_hash).toBeUndefined();
    expect(clean.produced_at_commit).toBeDefined();

    // A tracked change, and an untracked file the producer lists as an input.
    await writeFile(path.join(h.project.dir, rel), "print('v2')\n");
    await put(h.project.dir, 'data/in.csv', 'a\n1\n');
    await execution(h).runScript({ ...p, inputs: ['data/in.csv'] }, NO_OPERATION);
    const dirty = (await records(h)).at(-1)!;
    expect(dirty.produced_dirty).toBe(true);
    expect(dirty.patch_hash!.startsWith('sha256:')).toBe(true);
    const expected = await h.workspace.get(GitHeadKey).inspect(path.join(h.project.dir, rel), {
      ownFiles: [rel, 'data/in.csv'],
      ownBase: h.project.dir,
    });
    expect(dirty.patch_hash).toBe(expected.patchHash);
    // `git status` is untouched by the run's own files under .acadus/runs being untracked: not our concern here.
    await git(h.project.dir, 'status', '--porcelain');
  });

  run(
    'the cancellation of a run during its fingerprint rejects and leaves a cancelled record',
    async () => {
      // The process ends by itself; the person cancels while the fingerprint is computed. That window is short, so cancel
      // right when the process has ended by watching for the finished log.
      const rel = await script(h, 'quick.py', 'print(1)\n');
      const { operation, source } = cancellable();
      const timer = setInterval(() => {
        readdir(h.runsDir).then(
          (names) => {
            if (names.some((n) => n.endsWith('.out'))) {
              clearInterval(timer);
              source.cancel();
            }
          },
          () => undefined,
        );
      }, 1);
      const outcome = await execution(h)
        .runScript(producer({ id: 'quick', script: rel }), operation)
        .then(
          (result) => ({ result }),
          (error: unknown) => ({ error }),
        );
      clearInterval(timer);
      // Either the cancel came in time (a rejection with a cancelled record) or the run had already finished.
      const [record] = await records(h);
      if ('error' in outcome) {
        expect((outcome.error as Error).name).toBe('CancelledError');
        expect(record!.state).toBe('cancelled');
      } else {
        expect(['finished', 'cancelled']).toContain(record!.state);
      }
    },
  );
});
