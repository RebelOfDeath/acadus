#!/usr/bin/env node
// Starts the Acadus MCP server for Claude Code: `acadus mcp --project <dir>`.
//
// It looks for the CLI in this order: the plugin option "Acadus command" (ACADUS_CLI), an `acadus` command on
// PATH, then `npx -y @acadus-io/cli`. When none of them starts, it serves one tool, acadus_status, whose answer
// says why and how to install the CLI, so Claude can tell the person instead of the server failing silently.
// Plain Node, no dependencies.

import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import path from 'node:path';

const projectDir = process.argv[2] || process.env.CLAUDE_PROJECT_DIR || process.cwd();
const windows = process.platform === 'win32';

/** The commands to try, each as [command, ...args, label]. */
function candidates() {
  const list = [];
  const configured = (process.env.ACADUS_CLI ?? '').trim();
  if (configured !== '') {
    const parts = configured.split(/\s+/);
    // A path to the bundled CLI file runs with this Node.
    if (parts.length === 1 && /\.(c?js|mjs)$/.test(parts[0])) parts.unshift(process.execPath);
    list.push({ argv: parts, label: `the plugin option "Acadus command" (${configured})` });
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
process.stdin.on('data', (chunk) => {
  if (!committed) pending.push(chunk);
  forward?.(chunk);
});
process.stdin.on('end', () => forward?.(null));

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
  child.stdout.on('data', (chunk) => {
    answered = true;
    committed = true;
    pending.length = 0;
    process.stdout.write(chunk);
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

const HELP = (tried) => `The Acadus tools are not available: the acadus command could not be started.

Tried:
${tried.map((t) => `- ${t}`).join('\n')}

To fix it, do one of these, then run /mcp and reconnect the acadus server (or restart Claude Code):
- Install the CLI: npm install -g @acadus-io/cli (needs Node 20 or newer).
- Build it from a checkout of https://github.com/RebelOfDeath/acadus: cd vscode && npm ci && npm run build -w packages/cli, then npm link in vscode/packages/cli puts acadus on PATH.
- Point the plugin at a CLI you have: /plugin configure acadus@acadus and set "Acadus command", for example node /path/to/acadus.cjs.`;

/** A minimal MCP server whose one tool explains what is missing. */
function serveSetupHelp() {
  committed = true;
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
