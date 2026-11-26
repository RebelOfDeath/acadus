import type {
  FindExecutableOptions,
  ProcessResult,
  ProcessRunner,
  ProcessSpec,
  RunningProcess,
} from '@acadus/core';

export const UNTRUSTED_MESSAGE =
  'Acadus does not run programs in a workspace you have not trusted. Trust the workspace (Manage Workspace Trust) to continue.';

function refused(): ProcessResult {
  return {
    exitCode: null,
    signal: null,
    stdout: '',
    stderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
    timedOut: false,
    cancelled: false,
    durationMs: 0,
    startError: { code: 'EPERM', message: UNTRUSTED_MESSAGE },
  };
}

/**
 * A {@link ProcessRunner} that starts nothing while the workspace is untrusted (the extension declares
 * limited support for untrusted workspaces, `capabilities.untrustedWorkspaces`). The refusal is a start
 * error, as the contract requires for a program that cannot start. Looking for an executable is allowed.
 */
export class TrustedProcessRunner implements ProcessRunner {
  constructor(
    private readonly inner: ProcessRunner,
    private readonly isTrusted: () => boolean,
  ) {}

  run(spec: ProcessSpec): Promise<ProcessResult> {
    return this.isTrusted() ? this.inner.run(spec) : Promise.resolve(refused());
  }

  spawn(spec: ProcessSpec): RunningProcess {
    if (this.isTrusted()) return this.inner.spawn(spec);
    return {
      pid: undefined,
      result: Promise.resolve(refused()),
      write() {},
      closeStdin() {},
      kill() {},
    };
  }

  findExecutable(name: string, options?: FindExecutableOptions): Promise<string | undefined> {
    return this.inner.findExecutable(name, options);
  }
}
