import os from 'node:os';
import type { ProcessResult } from '../contracts/process';

/**
 * The exit code to record for a process that ended. A process that a signal ended has `exitCode: null`; the JVM
 * (and a POSIX shell) report 128 plus the signal number for it, for example 143 for SIGTERM and 137 for SIGKILL, and
 * so does this port, so records and results of a timed-out or cancelled run read the same in both IDEs. A process
 * that never started (no exit code and no signal) is -1.
 */
export function exitCodeOf(result: Pick<ProcessResult, 'exitCode' | 'signal'>): number {
  if (result.exitCode !== null) return result.exitCode;
  if (result.signal !== null) {
    const number = (os.constants.signals as Record<string, number | undefined>)[result.signal];
    return number !== undefined ? 128 + number : 128;
  }
  return -1;
}
