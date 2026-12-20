import type { Writable } from 'node:stream';
import type { Logger } from '@acadus/core';

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error';

const ORDER: readonly LogLevel[] = ['trace', 'debug', 'info', 'warn', 'error'];

export function parseLogLevel(text: string | undefined, fallback: LogLevel): LogLevel {
  const wanted = text?.trim().toLowerCase();
  return ORDER.find((level) => level === wanted) ?? fallback;
}

/** A {@link Logger} that writes lines to a stream (stderr), so stdout stays free for results and protocol. */
export class StreamLogger implements Logger {
  constructor(
    private readonly output: Writable,
    private readonly minLevel: LogLevel,
  ) {}

  private write(level: LogLevel, message: string, args: unknown[]): void {
    if (ORDER.indexOf(level) < ORDER.indexOf(this.minLevel)) return;
    const extra = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    this.output.write(`[acadus ${level}] ${message}${extra ? ` ${extra}` : ''}\n`);
  }

  trace(message: string, ...args: unknown[]): void {
    this.write('trace', message, args);
  }
  debug(message: string, ...args: unknown[]): void {
    this.write('debug', message, args);
  }
  info(message: string, ...args: unknown[]): void {
    this.write('info', message, args);
  }
  warn(message: string, ...args: unknown[]): void {
    this.write('warn', message, args);
  }
  error(error: string | Error, ...args: unknown[]): void {
    this.write('error', error instanceof Error ? (error.stack ?? error.message) : error, args);
  }
}
