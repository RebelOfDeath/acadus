import { runCli } from './cli';

const abort = new AbortController();
process.once('SIGINT', () => abort.abort());
process.once('SIGTERM', () => abort.abort());

runCli({
  argv: process.argv.slice(2),
  cwd: process.cwd(),
  env: process.env,
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
  interactive: process.stdin.isTTY && process.stderr.isTTY,
  signal: abort.signal,
}).then(
  (code) => {
    process.exitCode = code;
    // The MCP server and long runs leave handles behind on abort; a finished command should not wait for them.
    if (abort.signal.aborted) process.exit(code === 0 ? 130 : code);
  },
  (error: unknown) => {
    process.stderr.write(
      `acadus: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exit(1);
  },
);
