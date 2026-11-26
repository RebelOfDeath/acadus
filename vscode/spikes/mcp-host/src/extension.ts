import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { startMcpHost, type RunningHost } from './mcpHost';
import { registerTools } from './tools';
import { URL_ENV, TOKEN_ENV, writeAgentConfigs } from './agentConfig';

/**
 * Spike only. ACADUS_SPIKE_OUT is a scratch directory for logs, the server info and the agent configs; the real
 * extension never writes configs on its own. The other ACADUS_SPIKE_* variables select a strategy to compare.
 */
const OUT = process.env.ACADUS_SPIKE_OUT;
const PORT_STRATEGY = process.env.ACADUS_SPIKE_PORT ?? 'random'; // random | stable
const TOKEN_STRATEGY = process.env.ACADUS_SPIKE_TOKEN ?? 'ephemeral'; // ephemeral | persisted
const AUTO_ANSWER = process.env.ACADUS_SPIKE_AUTOANSWER; // allow | deny: skips the modal (test seam)

let host: RunningHost | undefined;
let logFile: string | undefined;

function log(message: string): void {
  const line = `${new Date().toISOString()} [pid ${process.pid}] ${message}\n`;
  if (logFile) fs.appendFileSync(logFile, line);
}

function workspaceKey(): string {
  const folders = vscode.workspace.workspaceFolders?.map((f) => f.uri.toString()).join('|') ?? 'none';
  return createHash('sha256').update(folders).digest('hex').slice(0, 12);
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  if (OUT) {
    fs.mkdirSync(OUT, { recursive: true });
    logFile = path.join(OUT, `host-${workspaceKey()}.log`);
  }
  log(`activate: remoteName=${vscode.env.remoteName ?? 'none'} extensionKind=${context.extension.extensionKind} ` +
    `uiKind=${vscode.env.uiKind} workspace=${vscode.workspace.workspaceFolders?.map((f) => f.uri.toString()).join(',')}`);

  const preferredPort = PORT_STRATEGY === 'stable' ? context.workspaceState.get<number>('mcpPort') : undefined;
  const storedToken = TOKEN_STRATEGY === 'persisted' ? await context.secrets.get('mcpToken') : undefined;

  host = await startMcpHost({
    preferredPort,
    token: storedToken,
    log,
    mode: process.env.ACADUS_SPIKE_MODE === 'stateful' ? 'stateful' : 'stateless',
    sessionIdleMs: process.env.ACADUS_SPIKE_SESSION_TTL_MS ? Number(process.env.ACADUS_SPIKE_SESSION_TTL_MS) : undefined,
    registerTools: (server) => registerTools(server, {
      log,
      autoAnswer: () => (AUTO_ANSWER === 'allow' || AUTO_ANSWER === 'deny' ? AUTO_ANSWER : undefined)
    })
  });
  if (PORT_STRATEGY === 'stable') await context.workspaceState.update('mcpPort', host.port);
  if (TOKEN_STRATEGY === 'persisted' && !storedToken) await context.secrets.store('mcpToken', host.token);
  log(`started port=${host.port} fellBack=${host.portFellBack} tokenReused=${storedToken !== undefined}`);

  // Integrated terminals get the address and token, so a committed .mcp.json can name ${ACADUS_MCP_URL}.
  // persistent=false keeps stale values from an earlier window out of terminals after a reload.
  const env = context.environmentVariableCollection;
  env.persistent = false;
  env.description = 'Acadus MCP server address and token for agents started in this window';
  env.replace(URL_ENV, host.url);
  env.replace(TOKEN_ENV, host.token);

  // VS Code's own agents. The token goes in at resolve time, so provideMcpServerDefinitions (called eagerly) never carries it.
  const changed = new vscode.EventEmitter<void>();
  const current = host;
  context.subscriptions.push(changed, vscode.lm.registerMcpServerDefinitionProvider('acadusSpike.servers', {
    onDidChangeMcpServerDefinitions: changed.event,
    provideMcpServerDefinitions: () => {
      log('provider: provideMcpServerDefinitions');
      return [new vscode.McpHttpServerDefinition('Acadus (spike)', vscode.Uri.parse(current.url), {}, String(current.port))];
    },
    resolveMcpServerDefinition: (definition) => {
      log(`provider: resolveMcpServerDefinition ${definition.label} instanceOfHttp=${definition instanceof vscode.McpHttpServerDefinition}`);
      if (definition instanceof vscode.McpHttpServerDefinition) definition.headers = { Authorization: `Bearer ${current.token}` };
      return definition;
    }
  }));

  const info = { pid: process.pid, port: host.port, url: host.url, token: host.token, workspaceKey: workspaceKey(),
    remoteName: vscode.env.remoteName ?? null, portFellBack: host.portFellBack, startedAt: new Date().toISOString() };
  if (OUT) {
    const infoFile = path.join(OUT, `info-${workspaceKey()}.json`);
    fs.writeFileSync(infoFile, JSON.stringify(info, null, 2), { mode: 0o600 });
    writeAgentConfigs(path.join(OUT, `configs-${workspaceKey()}`), host);
    pollControl(context, OUT, info);
  }

  context.subscriptions.push(vscode.commands.registerCommand('acadusSpike.showInfo', () =>
    vscode.window.showInformationMessage(`Acadus MCP spike: ${host?.url} (${host?.sessionCount()} sessions)`)));
}

/** Test driver channel: a file `control-<workspaceKey>.cmd` with one command, deleted after it runs. */
function pollControl(context: vscode.ExtensionContext, out: string, info: Record<string, unknown>): void {
  const file = path.join(out, `control-${workspaceKey()}.cmd`);
  const timer = setInterval(() => {
    let command: string;
    try { command = fs.readFileSync(file, 'utf8').trim(); } catch { return; }
    fs.rmSync(file, { force: true });
    log(`control: ${command}`);
    const [name, ...args] = command.split(' ');
    if (name === 'reload') void vscode.commands.executeCommand('workbench.action.reloadWindow');
    else if (name === 'close') void vscode.commands.executeCommand('workbench.action.closeWindow');
    else if (name === 'sessions') fs.writeFileSync(path.join(out, `sessions-${workspaceKey()}.txt`), String(host?.sessionCount()));
    else if (name === 'terminal-env') {
      const target = path.join(out, `terminal-env-${workspaceKey()}.txt`);
      const terminal = vscode.window.createTerminal({ name: 'spike' });
      terminal.sendText(`env | grep '^ACADUS_MCP' | sed 's/TOKEN=.*/TOKEN=<set>/' > '${target}'`);
    } else if (name === 'cmds') {
      void vscode.commands.getCommands(true).then((all) => fs.writeFileSync(path.join(out, `cmds-${workspaceKey()}.txt`), all.filter((c) => new RegExp(args.join(' ') || 'mcp', 'i').test(c)).join('\n')));
    } else if (name === 'exec') {
      // exec <command> [json args]: runs any command and writes its result, for driving VS Code's MCP UI from the test.
      const [command, ...rest] = args;
      const parsed = rest.length ? (JSON.parse(rest.join(' ')) as unknown[]) : [];
      const result = path.join(out, `exec-${workspaceKey()}.txt`);
      void Promise.resolve(vscode.commands.executeCommand(command!, ...parsed))
        .then((value) => fs.writeFileSync(result, JSON.stringify(value ?? null)), (error) => fs.writeFileSync(result, `ERROR ${String(error)}`));
    } else if (name === 'open') {
      void vscode.workspace.openTextDocument(vscode.Uri.file(args.join(' '))).then((d) => vscode.window.showTextDocument(d));
    }
  }, 200);
  context.subscriptions.push({ dispose: () => clearInterval(timer) });
  void info;
}

export async function deactivate(): Promise<void> {
  log('deactivate called');
  await host?.dispose();
  host = undefined;
  log('deactivate finished');
}

