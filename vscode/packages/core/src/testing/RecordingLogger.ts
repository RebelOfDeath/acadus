import type { Logger } from '../contracts';

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  level: LogLevel;
  message: string;
  args: unknown[];
}

/** A {@link Logger} that keeps what it was given. */
export class RecordingLogger implements Logger {
  readonly entries: LogEntry[] = [];

  private add(level: LogLevel, message: string | Error, args: unknown[]): void {
    this.entries.push({
      level,
      message: message instanceof Error ? message.message : message,
      args,
    });
  }

  trace(message: string, ...args: unknown[]): void {
    this.add('trace', message, args);
  }
  debug(message: string, ...args: unknown[]): void {
    this.add('debug', message, args);
  }
  info(message: string, ...args: unknown[]): void {
    this.add('info', message, args);
  }
  warn(message: string, ...args: unknown[]): void {
    this.add('warn', message, args);
  }
  error(error: string | Error, ...args: unknown[]): void {
    this.add('error', error, args);
  }

  /** Messages at `level`. */
  messages(level: LogLevel): string[] {
    return this.entries.filter((e) => e.level === level).map((e) => e.message);
  }
}
