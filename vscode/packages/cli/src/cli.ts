import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import { CancellationTokenSource, ToolError } from '@acadus/core';
import { type CommandIo, UsageError } from './commands/common';
import { runInit } from './commands/init';
import { runRegenerate } from './commands/regenerate';
import { runSetup } from './commands/setup';
import { runStatus } from './commands/status';
import { runSubmitCheck } from './commands/submitCheck';
import { runTool } from './commands/tool';
import { CliHost, findProjectRoot } from './host';
import { runMcp } from './mcp/run';
import { ToolFailure, LocalTools } from './tools';

declare const __ACADUS_CLI_VERSION__: string | undefined;

export const CLI_VERSION =
  typeof __ACADUS_CLI_VERSION__ === 'string' ? __ACADUS_CLI_VERSION__ : '0.0.0-dev';

/** Everything the CLI takes from its surroundings, so tests can run it without a process of its own. */
export interface CliEnvironment {
  argv: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  stdin: Readable;
  stdout: Writable;
  stderr: Writable;
  /** Whether a person is at the terminal (stdin and stderr are TTYs). */
  interactive: boolean;
  /** The user's home folder, for `~/.acadus`. Default: the operating system's. */
  homeDir?: string;
  /** Stops long work (Ctrl-C). */
  signal?: AbortSignal;
}

const HELP = `acadus: keep a LaTeX manuscript in step with the code that produced its results

Usage
  acadus setup [name] [--json]                  Show what Acadus can do here, or set up one part of it
  acadus init [--template <name>] [options]     Set up an Acadus project in this folder
  acadus status [--json] [--check]              Show stale results, broken claims and problems
  acadus regenerate [artifact-id...] [--all-stale]
                                                Rerun producers and update the manuscript values
  acadus submit-check [main.tex] [--venue <id>] [--json]
                                                Check the manuscript against a venue's rules
  acadus tool <name> [json-args] | --list       Run one Acadus tool and print its JSON result
  acadus mcp                                    Serve the Acadus tools over MCP (stdio)

Options for every command
  -C, --project <dir>     The project folder. Default: ACADUS_PROJECT_DIR, CLAUDE_PROJECT_DIR, or the
                          nearest folder at or above the current one that has .acadus/.
  -h, --help              Show this text.
  -v, --version           Show the version.

acadus setup
  Without a name it lists every part with its state and changes nothing. With one it sets up that part alone.
      --url <link>        For overleaf: the project's git link. The token comes from ACADUS_OVERLEAF_TOKEN.
      --json              Print machine-readable JSON.

acadus init
  -t, --template <name>   Venue template (plain by default). --list-templates shows the choices.
      --manuscript-root <dir>   Manuscript folder inside the project (paper by default).
      --example-producer  Add scripts/example_producer.py.
      --git               Run git init when the folder is not a repository.
      --no-requirements   Do not add acadus-exp to requirements.txt.
      --gitignore-artifacts     Add results/ and figures/ to .gitignore.
      --dry-run           List what would be created and create nothing.
      --list-templates    List the templates and exit.

acadus status
      --json              Print machine-readable JSON.
      --check             Exit with 1 when something is stale, a claim does not hold, or a problem is reported.
      --reindex           Rebuild the provenance graph first.

acadus regenerate
      --all-stale         Rerun every producer with stale artifacts and what depends on them.
      --target <name>     An acadus-exp target.
      --param <k=v>       An acadus-exp parameter. Repeatable.
      --apply-rewrites    Apply each proposed rewrite of the text around a changed value.
      --no-ai             Do not call a model for rewrites; only substitute the new value.
      --json              Print machine-readable JSON.

acadus submit-check
      --venue <id>        The venue, such as neurips-2026. Default: the style file the manuscript loads.
      --offline           Look up the references in the cache only.
      --no-compile        Check the PDF as it is, without compiling first.
      --json              Print machine-readable JSON.
  Needs acadus-kb with submit-check. Exits with 1 when there are findings.

acadus tool
      --list              List the tools with the first sentence of each description.
  The arguments are one JSON object, for example: acadus tool list_runs '{"limit": 5}'.
  The result is the tool's JSON on stdout. A tool that reports an error exits with 1.

Settings come from environment variables (ACADUS_LATEX_ENGINE, ACADUS_RUNNER_KIND, ...), the project's
.acadus/settings.json and ~/.acadus/settings.json. Docs: https://acadus.io/docs/settings.html
`;

function lineWriter(stream: Writable): (line: string) => void {
  return (line) => void stream.write(`${line}\n`);
}

function parseParams(values: readonly string[]): Record<string, string> {
  const params: Record<string, string> = {};
  for (const item of values) {
    const at = item.indexOf('=');
    if (at <= 0) throw new UsageError(`--param needs key=value, not '${item}'.`);
    params[item.slice(0, at)] = item.slice(at + 1);
  }
  return params;
}

function projectDirFor(command: string, given: string | undefined, env: CliEnvironment): string {
  const named = given ?? env.env['ACADUS_PROJECT_DIR'] ?? env.env['CLAUDE_PROJECT_DIR'];
  if (named !== undefined && named.trim() !== '') return path.resolve(env.cwd, named);
  // `init` works on the folder the person is in; the others look for the project above it.
  if (command === 'init') return env.cwd;
  const root = findProjectRoot(env.cwd);
  // `setup` can write files, so a parent counts only when it is a project (`~/.acadus` makes home no project).
  if (command === 'setup' && !existsSync(path.join(root, '.acadus', 'manifest.yaml')))
    return env.cwd;
  return root;
}

/** Run one command line. Resolves with the exit code. */
export async function runCli(environment: CliEnvironment): Promise<number> {
  const out = lineWriter(environment.stdout);
  const err = lineWriter(environment.stderr);
  const [command, ...rest] = environment.argv;
  if (command === undefined || command === '-h' || command === '--help' || command === 'help') {
    (command === undefined ? err : out)(HELP.trimEnd());
    return command === undefined ? 2 : 0;
  }
  if (command === '-v' || command === '--version' || command === 'version') {
    out(CLI_VERSION);
    return 0;
  }

  const cancel = new CancellationTokenSource();
  const onAbort = (): void => cancel.cancel();
  environment.signal?.addEventListener('abort', onAbort, { once: true });
  let host: CliHost | undefined;
  try {
    const io: CommandIo = { out, err, interactive: environment.interactive };
    switch (command) {
      case 'setup': {
        const { values, positionals } = parseArgs({
          args: [...rest],
          allowPositionals: true,
          options: { ...COMMON, url: { type: 'string' }, json: { type: 'boolean' } },
        });
        if (values.help) return help(out);
        if (positionals.length > 1) throw new UsageError('Name one part at a time.');
        host = newHost(environment, projectDirFor(command, values.project, environment), cancel);
        const result = await runSetup(
          host,
          io,
          { feature: positionals[0], url: values.url, json: values.json === true },
          environment.env['ACADUS_OVERLEAF_TOKEN'],
        );
        return result.code;
      }
      case 'init': {
        const { values } = parseArgs({
          args: [...rest],
          options: {
            ...COMMON,
            template: { type: 'string', short: 't' },
            'manuscript-root': { type: 'string' },
            'example-producer': { type: 'boolean' },
            git: { type: 'boolean' },
            'no-requirements': { type: 'boolean' },
            'gitignore-artifacts': { type: 'boolean' },
            'dry-run': { type: 'boolean' },
            'list-templates': { type: 'boolean' },
          },
        });
        if (values.help) return help(out);
        host = newHost(environment, projectDirFor(command, values.project, environment), cancel);
        const result = await runInit(host, io, {
          template: values.template,
          manuscriptRoot: values['manuscript-root'],
          exampleProducer: values['example-producer'] === true,
          git: values.git === true,
          requirements: values['no-requirements'] !== true,
          gitignoreArtifacts: values['gitignore-artifacts'] === true,
          dryRun: values['dry-run'] === true,
          listTemplates: values['list-templates'] === true,
        });
        return result.code;
      }
      case 'status': {
        const { values } = parseArgs({
          args: [...rest],
          options: {
            ...COMMON,
            json: { type: 'boolean' },
            check: { type: 'boolean' },
            reindex: { type: 'boolean' },
          },
        });
        if (values.help) return help(out);
        host = newHost(environment, projectDirFor(command, values.project, environment), cancel);
        const result = await runStatus(new LocalTools(host), io, {
          json: values.json === true,
          check: values.check === true,
          reindex: values.reindex === true,
        });
        return result.code;
      }
      case 'regenerate': {
        const { values, positionals } = parseArgs({
          args: [...rest],
          allowPositionals: true,
          options: {
            ...COMMON,
            'all-stale': { type: 'boolean' },
            target: { type: 'string' },
            param: { type: 'string', multiple: true },
            'apply-rewrites': { type: 'boolean' },
            'no-ai': { type: 'boolean' },
            json: { type: 'boolean' },
          },
        });
        if (values.help) return help(out);
        host = newHost(environment, projectDirFor(command, values.project, environment), cancel, {
          ...(values['no-ai'] === true ? { 'acadus.ai.backend': 'none' as const } : {}),
        });
        const result = await runRegenerate(new LocalTools(host), io, {
          ids: positionals,
          allStale: values['all-stale'] === true,
          target: values.target,
          params: parseParams(values.param ?? []),
          applyRewrites: values['apply-rewrites'] === true,
          json: values.json === true,
        });
        return result.code;
      }
      case 'submit-check': {
        const { values, positionals } = parseArgs({
          args: [...rest],
          allowPositionals: true,
          options: {
            ...COMMON,
            venue: { type: 'string' },
            offline: { type: 'boolean' },
            'no-compile': { type: 'boolean' },
            json: { type: 'boolean' },
          },
        });
        if (values.help) return help(out);
        if (positionals.length > 1) throw new UsageError('Pass one main .tex file.');
        const projectDir = projectDirFor(command, values.project, environment);
        host = newHost(environment, projectDir, cancel);
        const [file] = positionals;
        const result = await runSubmitCheck(new LocalTools(host), io, {
          texFile:
            file === undefined
              ? undefined
              : path.relative(projectDir, path.resolve(environment.cwd, file)),
          venue: values.venue,
          offline: values.offline === true,
          compile: values['no-compile'] !== true,
          json: values.json === true,
        });
        return result.code;
      }
      case 'tool': {
        const { values, positionals } = parseArgs({
          args: [...rest],
          allowPositionals: true,
          options: { ...COMMON, list: { type: 'boolean' } },
        });
        if (values.help) return help(out);
        if (positionals.length > 2) throw new UsageError('Pass the arguments as one JSON object.');
        host = newHost(environment, projectDirFor(command, values.project, environment), cancel);
        const result = await runTool(new LocalTools(host), io, {
          name: positionals[0],
          args: positionals[1],
          list: values.list === true,
        });
        return result.code;
      }
      case 'mcp': {
        const { values } = parseArgs({ args: [...rest], options: { ...COMMON } });
        if (values.help) return help(out);
        await runMcp({
          projectDir: projectDirFor(command, values.project, environment),
          env: environment.env,
          stdin: environment.stdin,
          stdout: environment.stdout,
          stderr: environment.stderr,
          ...(environment.homeDir === undefined ? {} : { homeDir: environment.homeDir }),
          ...(environment.signal === undefined ? {} : { signal: environment.signal }),
          version: CLI_VERSION,
        });
        return 0;
      }
      default:
        throw new UsageError(`Unknown command '${command}'. Run \`acadus --help\`.`);
    }
  } catch (error) {
    if (error instanceof UsageError) {
      err(`acadus: ${error.message}`);
      return 2;
    }
    if (error instanceof ToolFailure || error instanceof ToolError) {
      err(`acadus: ${error.message}`);
      return 1;
    }
    if (
      error instanceof Error &&
      'code' in error &&
      String(error.code).startsWith('ERR_PARSE_ARGS')
    ) {
      err(`acadus: ${error.message}`);
      return 2;
    }
    err(`acadus: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    return 1;
  } finally {
    environment.signal?.removeEventListener('abort', onAbort);
    host?.dispose();
    cancel.dispose();
  }
}

const COMMON = {
  project: { type: 'string', short: 'C' },
  help: { type: 'boolean', short: 'h' },
} as const;

function help(out: (line: string) => void): number {
  out(HELP.trimEnd());
  return 0;
}

function newHost(
  environment: CliEnvironment,
  projectDir: string,
  cancel: CancellationTokenSource,
  modeDefaults: ConstructorParameters<typeof CliHost>[0]['modeDefaults'] = {},
): CliHost {
  return new CliHost({
    projectDir,
    env: environment.env,
    output: environment.stderr,
    interactive: environment.interactive,
    showProgress: true,
    prompts: { token: cancel.token },
    modeDefaults,
    ...(environment.homeDir === undefined ? {} : { homeDir: environment.homeDir }),
  });
}
