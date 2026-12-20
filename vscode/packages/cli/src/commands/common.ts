/** Where a command writes: results to stdout, everything else to stderr. */
export interface CommandIo {
  out(line: string): void;
  err(line: string): void;
  /** Whether a person can answer questions on the terminal. */
  interactive: boolean;
}

export interface CommandResult {
  /** 0 success, 1 the work failed or found problems, 2 the command line was wrong. */
  code: number;
}

/** The command line is wrong. The message says how; the exit code is 2. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}
