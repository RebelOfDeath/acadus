import type { Logger } from '../contracts';

/** A {@link Logger} that writes to the console, for scripts and for running core without the editor. */
export class ConsoleLogger implements Logger {
  constructor(private readonly minLevel: 'trace' | 'debug' | 'info' | 'warn' | 'error' = 'info') {}

  private enabled(level: 'trace' | 'debug' | 'info' | 'warn' | 'error'): boolean {
    const order = ['trace', 'debug', 'info', 'warn', 'error'];
    return order.indexOf(level) >= order.indexOf(this.minLevel);
  }

  trace(message: string, ...args: unknown[]): void {
    if (this.enabled('trace')) console.debug(message, ...args);
  }
  debug(message: string, ...args: unknown[]): void {
    if (this.enabled('debug')) console.debug(message, ...args);
  }
  info(message: string, ...args: unknown[]): void {
    if (this.enabled('info')) console.info(message, ...args);
  }
  warn(message: string, ...args: unknown[]): void {
    if (this.enabled('warn')) console.warn(message, ...args);
  }
  error(error: string | Error, ...args: unknown[]): void {
    if (this.enabled('error')) console.error(error, ...args);
  }
}
