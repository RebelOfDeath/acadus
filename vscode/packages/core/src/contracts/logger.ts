/**
 * Where diagnostics go. The method set and argument shapes of `vscode.LogOutputChannel`, so the extension
 * can pass its `Acadus` output channel directly. Never log a secret, a prompt or a manuscript passage.
 */
export interface Logger {
  trace(message: string, ...args: unknown[]): void;
  debug(message: string, ...args: unknown[]): void;
  info(message: string, ...args: unknown[]): void;
  warn(message: string, ...args: unknown[]): void;
  error(error: string | Error, ...args: unknown[]): void;
}

/** Discards every message. */
export const NULL_LOGGER: Logger = Object.freeze({
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
});

/** A logger that prefixes every message, for the part of the code that owns a name. */
export function prefixedLogger(logger: Logger, prefix: string): Logger {
  const tag = `[${prefix}] `;
  return {
    trace: (m, ...a) => logger.trace(tag + m, ...a),
    debug: (m, ...a) => logger.debug(tag + m, ...a),
    info: (m, ...a) => logger.info(tag + m, ...a),
    warn: (m, ...a) => logger.warn(tag + m, ...a),
    error: (e, ...a) => logger.error(typeof e === 'string' ? tag + e : e, ...a),
  };
}
