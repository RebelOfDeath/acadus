/**
 * Placeholder for the `claude-cli` engine (workstream C4 replaces this file).
 *
 * This directory is the only place that may build a Claude Code command line. The guard test in
 * `test/guards/claudeCliGuard.test.ts` fails when any other source file mentions the helper below.
 */
export const ClaudeCli = {
  buildCommand(): never {
    throw new Error('ClaudeCli.buildCommand is not ported yet');
  },
};
