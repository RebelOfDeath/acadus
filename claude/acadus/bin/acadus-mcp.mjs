#!/usr/bin/env node
// Starts the Acadus MCP server for the Claude Code and Codex plugins: `acadus mcp --project <dir>`.
//
// It looks for the CLI in this order: the plugin option "Acadus command" (ACADUS_CLI), an `acadus` command on
// PATH, then `npx -y @acadus-io/cli`. When none of them starts, it serves one tool, acadus_status, whose answer
// says why and how to install the CLI, so the agent can tell the person instead of the server failing silently.
// Plain Node, no dependencies. The Codex plugin runs a copy of this file (codex/acadus/bin/), which
// scripts/sync-codex-plugins.py writes, so edit this one.
//
// The project folder is the first argument, else ACADUS_PROJECT_DIR, else CLAUDE_PROJECT_DIR. The Codex plugin
// sets ACADUS_MCP_CLIENT=codex and passes none of them, because Codex starts plugin servers in the plugin's own
// folder and tells them nothing about the session's folder. Then every tool call must name its project with
// `projectPath`: a call without one gets an error that says so, and the server's instructions say it too.

import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const client = process.env.ACADUS_MCP_CLIENT === 'codex' ? 'codex' : 'claude';
const named = process.argv[2] || process.env.ACADUS_PROJECT_DIR || process.env.CLAUDE_PROJECT_DIR || '';
/** True when the server does not know the project, so each call has to name it. */
const callsNameProject = client === 'codex' && named.trim() === '';
// With callsNameProject the CLI still needs a folder; no call reaches it without a projectPath.
const projectDir = named.trim() || (callsNameProject ? process.env.PLUGIN_DATA || os.tmpdir() : process.cwd());
const windows = process.platform === 'win32';

const PROJECT_PATH_NOTE =
  'This server does not know which folder the session works in. Pass projectPath, the absolute path of the ' +
  'project folder (the working directory), on every call.';

/** The commands to try, each as [command, ...args, label]. */
function candidates() {
  const list = [];
  const configured = (process.env.ACADUS_CLI ?? '').trim();
  if (configured !== '') {
    const parts = configured.split(/\s+/);
    // A path to the bundled CLI file runs with this Node.
    if (parts.length === 1 && /\.(c?js|mjs)$/.test(parts[0])) parts.unshift(process.execPath);
    const source = client === 'codex' ? 'ACADUS_CLI' : 'the plugin option "Acadus command"';
    list.push({ argv: parts, label: `${source} (${configured})` });
  }
  const onPath = which('acadus');
  if (onPath) list.push({ argv: [onPath], label: `acadus on PATH (${onPath})` });
  if (process.env.ACADUS_MCP_NO_NPX !== '1') {
    list.push({ argv: [windows ? 'npx.cmd' : 'npx', '-y', '@acadus-io/cli'], label: 'npx -y @acadus-io/cli' });
  }
  return list;
}

function which(name) {
  const exts = windows ? (process.env.PATHEXT ?? '.EXE;.CMD').split(';') : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const file = path.join(dir, name + ext.toLowerCase());
      try {
        accessSync(file, constants.X_OK);
        return file;
      } catch {
        // not here
      }
    }
  }
  return null;
}

// Everything the client sent until a server answered, so the next candidate can get it again.
const pending = [];
let committed = false;
let forward = null;
let helpServing = false;

/** Splits a byte stream into lines and hands each complete line to `onLine`. */
function lineSplitter(onLine) {
  let buffer = '';
  return (chunk) => {
    buffer += chunk.toString();
    let at;
    while ((at = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      onLine(line);
    }
  };
}

const writeMessage = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

/** A tools/call without projectPath, which the server cannot place, or undefined for any other line. */
function callWithoutProject(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (message?.method !== 'tools/call' || message.id === undefined) return undefined;
  const given = message.params?.arguments?.projectPath;
  return typeof given === 'string' && given.trim() !== '' ? undefined : message;
}

function fromClient(chunk) {
  if (!committed) pending.push(chunk);
  forward?.(chunk);
}

process.stdin.on(
  'data',
  callsNameProject
    ? lineSplitter((line) => {
        const call = helpServing ? undefined : callWithoutProject(line);
        if (call) {
          const text = `${PROJECT_PATH_NOTE} Call ${call.params?.name ?? 'the tool'} again with projectPath.`;
          return writeMessage({ jsonrpc: '2.0', id: call.id, result: { content: [{ type: 'text', text }], isError: true } });
        }
        fromClient(Buffer.from(`${line}\n`));
      })
    : fromClient,
);
process.stdin.on('end', () => forward?.(null));

/** Adds the projectPath note to the instructions of the server's initialize answer. */
function withProjectNote(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return line;
  }
  const result = message?.result;
  if (!result || typeof result !== 'object' || !('serverInfo' in result)) return line;
  result.instructions = result.instructions ? `${result.instructions}\n\n${PROJECT_PATH_NOTE}` : PROJECT_PATH_NOTE;
  return JSON.stringify(message);
}

const tried = [];

function attempt(list) {
  const next = list.shift();
  if (!next) return serveSetupHelp();
  const [command, ...args] = next.argv;
  let child;
  try {
    child = spawn(command, [...args, 'mcp', '--project', projectDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: windows && command.endsWith('.cmd'),
    });
  } catch (error) {
    tried.push(`${next.label}: ${error.message}`);
    return attempt(list);
  }
  let answered = false;
  let stderrTail = '';
  child.stdin.on('error', () => undefined);
  for (const chunk of pending) child.stdin.write(chunk);
  forward = (chunk) => (chunk === null ? child.stdin.end() : child.stdin.write(chunk));
  const toClient = callsNameProject
    ? lineSplitter((line) => process.stdout.write(`${withProjectNote(line)}\n`))
    : (chunk) => process.stdout.write(chunk);
  child.stdout.on('data', (chunk) => {
    answered = true;
    committed = true;
    pending.length = 0;
    toClient(chunk);
  });
  child.stderr.on('data', (chunk) => {
    process.stderr.write(chunk);
    stderrTail = (stderrTail + chunk.toString()).slice(-2000);
  });
  const failed = (reason) => {
    if (answered) return;
    answered = true;
    forward = null;
    tried.push(`${next.label}: ${reason}`);
    attempt(list);
  };
  child.on('error', (error) => failed(error.code === 'ENOENT' ? 'not found' : error.message));
  child.on('exit', (code) => {
    if (!answered) {
      if (/E404|404 Not Found/.test(stderrTail)) return failed('@acadus-io/cli was not found on the npm registry');
      const lines = stderrTail.trim().split('\n').filter(Boolean);
      const last = (lines.find((l) => /error/i.test(l)) ?? lines.pop() ?? '').trim();
      return failed(`exited with ${code}${last ? `: ${last}` : ''}`);
    }
    process.exit(code ?? 0);
  });
}

const FIXES = {
  claude: `To fix it, do one of these, then run /mcp and reconnect the acadus server (or restart Claude Code):
- Install the CLI: npm install -g @acadus-io/cli (needs Node 20 or newer).
- Build it from a checkout of https://github.com/RebelOfDeath/acadus: cd vscode && npm ci && npm run build -w packages/cli, then npm link in vscode/packages/cli puts acadus on PATH.
- Point the plugin at a CLI you have: /plugin configure acadus@acadus and set "Acadus command", for example node /path/to/acadus.cjs.`,
  codex: `To fix it, do one of these, then start a new Codex session:
- Install the CLI: npm install -g @acadus-io/cli (needs Node 20 or newer).
- Build it from a checkout of https://github.com/RebelOfDeath/acadus: cd vscode && npm ci && npm run build -w packages/cli, then npm link in vscode/packages/cli puts acadus on PATH.
- Use a CLI you have in place of the plugin's server: codex mcp add acadus -- node /path/to/acadus.cjs mcp. A server of your own with the same name replaces the plugin's, and it serves the folder Codex runs in.`,
};

const HELP = (tried) => `The Acadus tools are not available: the acadus command could not be started.

Tried:
${tried.map((t) => `- ${t}`).join('\n')}

${FIXES[client]}`;

/** A minimal MCP server whose one tool explains what is missing. */
function serveSetupHelp() {
  committed = true;
  helpServing = true;
  const text = HELP(tried);
  process.stderr.write(`${text}\n`);
  let buffer = '';
  const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
  const handle = (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const { id, method, params } = message;
    if (id === undefined) return;
    if (method === 'initialize') {
      return reply(id, {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'acadus', version: 'not-installed' },
        instructions: text,
      });
    }
    if (method === 'tools/list') {
      return reply(id, {
        tools: [
          {
            name: 'acadus_status',
            description:
              'The Acadus CLI is not installed, so the other Acadus tools are missing. Call this to get the install steps to show the user.',
            inputSchema: { type: 'object', properties: {} },
          },
        ],
      });
    }
    if (method === 'tools/call') return reply(id, { content: [{ type: 'text', text }], isError: true });
    if (method === 'ping') return reply(id, {});
    process.stdout.write(
      `${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: `${method} is not available` } })}\n`,
    );
  };
  forward = (chunk) => {
    if (chunk === null) return process.exit(0);
    buffer += chunk.toString();
    let at;
    while ((at = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line) handle(line);
    }
  };
  for (const chunk of pending.splice(0)) forward(chunk);
}

attempt(candidates());
