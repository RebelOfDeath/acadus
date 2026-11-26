import { chmod, mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import {
  ACADUS_MCP_SERVER_NAME,
  ACADUS_MCP_TOKEN_ENV,
  ACADUS_MCP_URL_ENV,
  type Environment,
  type ProcessRunner,
} from '@acadus/core';

/**
 * Connect Agents (decision L16): registering the extension's MCP server with Claude Code and Codex.
 *
 * Claude Code gets the server at its local scope: the entry of the project in the user's own
 * `.claude.json` (`projects["<project>"].mcpServers.acadus`), private to the user and never in a
 * committed `.mcp.json`. The token is written there as a literal, since a `${VAR}` header fails when Claude
 * Code starts outside a VS Code terminal. The entry is written to the file directly because `claude mcp add`
 * takes the header as an argument, and a secret never goes into a command line (it shows in `ps`).
 *
 * Codex gets `codex mcp add`, which names the environment variable that holds the token and so carries no
 * secret in its arguments.
 */

export interface ClaudeRegistration {
  /** The file that was changed. */
  readonly configPath: string;
  /** The project key the entry is under (its real path). */
  readonly projectKey: string;
  /** False when the entry already held this url and token. */
  readonly changed: boolean;
}

/** Where Claude Code keeps its user configuration: `$CLAUDE_CONFIG_DIR/.claude.json`, else `~/.claude.json`. */
export function claudeConfigPath(env: Pick<Environment, 'homeDir' | 'getEnv'>): string {
  const dir = env.getEnv('CLAUDE_CONFIG_DIR');
  return dir && dir.trim().length > 0
    ? path.join(dir, '.claude.json')
    : path.join(env.homeDir, '.claude.json');
}

/** The user's Claude configuration is not in the shape this code knows, or cannot be read. The message says what to do. */
export class ClaudeConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClaudeConfigError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Put the `acadus` server into the local scope of `projectRoot` in the user's Claude configuration. Only that
 * one entry is touched; everything else in the file is kept as parsed. The file is replaced atomically and
 * keeps its permissions (a new file is readable by the user only). A file that is not a JSON object is left
 * alone and reported.
 */
export async function registerWithClaudeCode(options: {
  env: Pick<Environment, 'homeDir' | 'getEnv'>;
  projectRoot: string;
  url: string;
  token: string;
}): Promise<ClaudeRegistration> {
  const configPath = claudeConfigPath(options.env);
  const projectKey = await realpath(options.projectRoot).catch(() => options.projectRoot);
  let text: string | undefined;
  try {
    text = await readFile(configPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new ClaudeConfigError(
        `Claude Code's configuration ${configPath} could not be read (${(error as Error).message}).`,
      );
    }
  }
  let root: Record<string, unknown> = {};
  if (text !== undefined && text.trim().length > 0) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new ClaudeConfigError(
        `Claude Code's configuration ${configPath} is not valid JSON, so it was left alone.`,
      );
    }
    if (!isRecord(parsed)) {
      throw new ClaudeConfigError(
        `Claude Code's configuration ${configPath} is not a JSON object, so it was left alone.`,
      );
    }
    root = parsed;
  }
  const projects = root['projects'] ?? {};
  if (!isRecord(projects)) {
    throw new ClaudeConfigError(
      `"projects" in ${configPath} is not an object, so Claude Code's configuration was left alone.`,
    );
  }
  const project = projects[projectKey] ?? {};
  if (!isRecord(project)) {
    throw new ClaudeConfigError(
      `The entry for ${projectKey} in ${configPath} is not an object, so it was left alone.`,
    );
  }
  const servers = project['mcpServers'] ?? {};
  if (!isRecord(servers)) {
    throw new ClaudeConfigError(
      `"mcpServers" of ${projectKey} in ${configPath} is not an object, so it was left alone.`,
    );
  }
  const entry = {
    type: 'http',
    url: options.url,
    headers: { Authorization: `Bearer ${options.token}` },
  };
  const current = servers[ACADUS_MCP_SERVER_NAME];
  if (JSON.stringify(current) === JSON.stringify(entry)) {
    return { configPath, projectKey, changed: false };
  }
  root['projects'] = {
    ...projects,
    [projectKey]: { ...project, mcpServers: { ...servers, [ACADUS_MCP_SERVER_NAME]: entry } },
  };
  const existing = await stat(configPath).catch(() => undefined);
  const mode = existing ? existing.mode & 0o777 : 0o600;
  await mkdir(path.dirname(configPath), { recursive: true });
  const temporary = path.join(
    path.dirname(configPath),
    `.${path.basename(configPath)}.${randomBytes(6).toString('hex')}.tmp`,
  );
  await writeFile(temporary, `${JSON.stringify(root, null, 2)}\n`, { mode });
  await chmod(temporary, mode);
  await rename(temporary, configPath);
  return { configPath, projectKey, changed: true };
}

export interface CodexRegistration {
  readonly ok: boolean;
  readonly message: string;
}

/**
 * `codex mcp add acadus --url <url> --bearer-token-env-var ACADUS_MCP_TOKEN` (after removing an older entry).
 * The token is not an argument: Codex reads it from the variable named, which integrated terminals of this
 * window have.
 */
export async function registerWithCodex(options: {
  process: ProcessRunner;
  executable: string;
  url: string;
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
}): Promise<CodexRegistration> {
  const found = await options.process.findExecutable(options.executable);
  if (found === undefined) {
    return {
      ok: false,
      message: `Codex was not found (${options.executable}). Install it, then run Connect Agents again.`,
    };
  }
  // A missing entry is not a failure.
  await options.process.run({
    argv: [found, 'mcp', 'remove', ACADUS_MCP_SERVER_NAME],
    cwd: options.cwd,
    env: options.env,
    timeoutMs: 30_000,
  });
  const added = await options.process.run({
    argv: [
      found,
      'mcp',
      'add',
      ACADUS_MCP_SERVER_NAME,
      '--url',
      options.url,
      '--bearer-token-env-var',
      ACADUS_MCP_TOKEN_ENV,
    ],
    cwd: options.cwd,
    env: options.env,
    timeoutMs: 30_000,
  });
  if (added.exitCode === 0 && !added.timedOut) {
    return { ok: true, message: 'Codex has the Acadus server (config.toml of CODEX_HOME).' };
  }
  const detail = (added.stderr || added.stdout || added.startError?.message || '').trim();
  return {
    ok: false,
    message: `codex mcp add failed${detail ? `: ${detail.split('\n')[0]}` : '.'}`,
  };
}

/** The lines that make a terminal outside VS Code see the server: for Codex, and for tools that read the variables. */
export function exportLines(url: string, platform: NodeJS.Platform): string[] {
  const token = `<the token, from the ${ACADUS_MCP_TOKEN_ENV} variable of a VS Code terminal>`;
  return platform === 'win32'
    ? [`set ${ACADUS_MCP_URL_ENV}=${url}`, `set ${ACADUS_MCP_TOKEN_ENV}=${token}`]
    : [`export ${ACADUS_MCP_URL_ENV}=${url}`, `export ${ACADUS_MCP_TOKEN_ENV}=${token}`];
}
