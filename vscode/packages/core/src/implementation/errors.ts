/**
 * A failure the person should read as it is: the message says what to do. Kotlin: `ImplementationException`.
 * The tool layer reports it as a normal error result.
 */
export class ImplementationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImplementationError';
  }
}
