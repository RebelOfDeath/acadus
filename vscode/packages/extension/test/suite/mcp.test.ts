/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import * as assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ACADUS_MCP_TOKEN_ENV, ACADUS_MCP_URL_ENV } from '@acadus/core';
import { resultShapeProblems } from '../../../core/test/ops/resultShape';
import { RecordingWindow, getExtension, waitFor } from './util';

/**
 * The MCP server of the running extension, from outside: an SDK client connects over HTTP to a temporary
 * copy of the iris-classification example (stand-ins for its producers) and calls tools.
 */
describe('The MCP server of the extension on the iris-classification example', () => {
  let window: RecordingWindow;
  let restore: { dispose(): void } | undefined;
  const clients: Client[] = [];
  let answer: 'Allow' | 'Deny' = 'Allow';
  let claudeDir: string | undefined;
  const previousClaudeDir = process.env['CLAUDE_CONFIG_DIR'];

  const api = () => getExtension().exports;
  const endpoint = () => {
    const current = api().shell.platform.mcp.current();
    assert.ok(current, 'the MCP server is running');
    return current;
  };

  async function connect(token = endpoint().token): Promise<Client> {
    const client = new Client({ name: 'integration-test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(endpoint().url), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    clients.push(client);
    return client;
  }

  const text = (result: unknown): string =>
    ((result as { content: { text: string }[] }).content[0] as { text: string }).text;
  async function call(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<{ isError: boolean; text: string; json: any }> {
    const client = await connect();
    const result = await client.callTool({ name, arguments: args });
    const body = text(result);
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      json = undefined;
    }
    return { isError: result.isError === true, text: body, json };
  }

  before(async function () {
    this.timeout(60_000);
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    await waitFor(() => extension.exports.shell.platform.mcp.current() !== undefined, 20_000);
    window = new RecordingWindow();
    window.answer = (request) =>
      request.modal ? (request.message.startsWith('Rotate') ? 'Rotate' : answer) : undefined;
    restore = extension.exports.shell.platform.window.substitute(window);
    // Connect Agents writes into a temporary Claude configuration, never into the real one.
    claudeDir = await mkdtemp(path.join(os.tmpdir(), 'acadus-claude-config-'));
    process.env['CLAUDE_CONFIG_DIR'] = claudeDir;
  });

  after(async () => {
    restore?.dispose();
    await Promise.allSettled(clients.map((c) => c.close()));
    if (previousClaudeDir === undefined) delete process.env['CLAUDE_CONFIG_DIR'];
    else process.env['CLAUDE_CONFIG_DIR'] = previousClaudeDir;
    if (claudeDir) await rm(claudeDir, { recursive: true, force: true });
    await vscode.workspace
      .getConfiguration()
      .update('acadus.mcp.braveMode', undefined, vscode.ConfigurationTarget.Global);
  });

  it('listens on 127.0.0.1 and refuses a request without the token', async () => {
    const { url } = endpoint();
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: '{}',
    });
    assert.equal(response.status, 401);
    const withOrigin = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${endpoint().token}`,
        origin: 'http://evil.example',
      },
      body: '{}',
    }).catch(() => undefined);
    // fetch may drop a forbidden Origin header; when it is sent the answer is 403, otherwise the call goes on.
    if (withOrigin && withOrigin.status !== 400) assert.ok([200, 403].includes(withOrigin.status));
  });

  it('gives integrated terminals the address and the token', () => {
    const collection = api().shell.context.environmentVariableCollection;
    assert.equal(collection.get(ACADUS_MCP_URL_ENV)?.value, endpoint().url);
    assert.equal(collection.get(ACADUS_MCP_TOKEN_ENV)?.value, endpoint().token);
    assert.equal(collection.persistent, false);
  });

  it('lists the 88 acadus_* tools', async () => {
    const { tools } = await (await connect()).listTools();
    assert.equal(tools.length, 88);
    assert.ok(tools.every((t) => t.name.startsWith('acadus_')));
  });

  it('reports the project with acadus_status and lists its producers and stale artifacts', async function () {
    this.timeout(60_000);
    const status = await call('acadus_status', { reindex: true });
    assert.equal(status.isError, false, status.text);
    assert.equal(status.json.acadusEnabled, true);
    assert.equal(status.json.producerCount, 2);
    assert.ok(status.json.artifactCount > 0);
    assert.ok(status.json.staleArtifacts.length > 0, 'nothing was produced in this copy yet');

    const producers = await call('acadus_list_producers');
    assert.deepEqual(producers.json.producers.map((p: { id: string }) => p.id).sort(), [
      'eda',
      'train',
    ]);
    const stale = await call('acadus_list_artifacts', { staleOnly: true });
    assert.ok(stale.json.artifacts.length > 0);
    assert.ok(
      stale.json.artifacts.every((a: { status: string }) => a.status !== 'fresh'),
      stale.text,
    );
  });

  it('returns the fields of tools/parity/mcp-tools.json from the read-only tools', async function () {
    this.timeout(120_000);
    process.env['ACADUS_MCP_TOOLS_JSON'] = path.join(
      getExtension().extensionPath,
      '..',
      '..',
      'tools',
      'parity',
      'mcp-tools.json',
    );
    const calls: [string, Record<string, unknown>][] = [
      ['acadus_status', {}],
      ['acadus_list_artifacts', {}],
      ['acadus_list_producers', {}],
      ['acadus_explain_freshness', { producerId: 'train' }],
      ['acadus_list_bindings', {}],
      ['acadus_verify_values', {}],
      ['acadus_list_runs', {}],
      ['acadus_list_pending_rewrites', {}],
      ['acadus_agent_jobs', {}],
      ['acadus_agent_engines', {}],
      ['acadus_list_templates', {}],
      ['acadus_list_skills', {}],
      ['acadus_targets', {}],
      ['acadus_get_settings', {}],
      ['acadus_kb_status', {}],
      ['acadus_bib_status', {}],
      ['acadus_detect_artifacts', { script: 'scripts/train.py' }],
    ];
    const failures: string[] = [];
    for (const [name, args] of calls) {
      const result = await call(name, args);
      if (result.isError) {
        failures.push(`${name}: ${result.text}`);
        continue;
      }
      failures.push(...resultShapeProblems(name, result.json));
    }
    assert.deepEqual(failures, []);
  });

  it('reports a bad argument and an unknown producer', async () => {
    const unknown = await call('acadus_explain_freshness', { producerId: 'nope' });
    assert.equal(unknown.isError, true);
    assert.match(unknown.text, /acadus_list_producers/);
    const client = await connect();
    await assert.rejects(client.callTool({ name: 'acadus_list_runs', arguments: { limit: 'x' } }));
  });

  it('refuses an Acadus project path that no folder contains', async () => {
    const result = await call('acadus_status', {
      projectPath: path.join(os.tmpdir(), 'elsewhere'),
    });
    assert.equal(result.isError, true);
    assert.match(result.text, /No open Acadus project contains/);
  });

  it('asks in a modal before it regenerates: Deny stops it, Allow runs both producers', async function () {
    this.timeout(120_000);
    answer = 'Deny';
    window.messages.length = 0;
    const denied = await call('acadus_regenerate_all_stale');
    assert.equal(denied.isError, true);
    assert.equal(denied.text, 'The user declined: regenerate all stale artifacts.');
    assert.ok(window.messages.some((m) => m.modal && m.message.includes('regenerate all stale')));

    answer = 'Allow';
    const report = await call('acadus_regenerate_all_stale');
    assert.equal(report.isError, false, report.text);
    assert.ok(report.json.runs.length >= 2, report.text);
    assert.ok(
      report.json.runs.every((r: { succeeded: boolean }) => r.succeeded),
      report.text,
    );
    assert.deepEqual(report.json.remainingStale, []);

    const runs = await call('acadus_list_runs', { limit: 5 });
    assert.ok(runs.json.runs.length >= 2);
    const log = await call('acadus_read_run_log', { runId: runs.json.runs[0].runId });
    assert.equal(log.isError, false);
    const after = await call('acadus_status');
    assert.deepEqual(after.json.staleArtifacts, []);
  });

  it('asks nothing in brave mode, which only the user settings can turn on', async function () {
    this.timeout(60_000);
    answer = 'Deny';
    window.messages.length = 0;
    await vscode.workspace
      .getConfiguration()
      .update('acadus.mcp.braveMode', true, vscode.ConfigurationTarget.Global);
    const result = await call('acadus_regenerate_all_stale');
    assert.equal(result.isError, false, result.text);
    assert.equal(window.messages.filter((m) => m.modal).length, 0);
    await vscode.workspace
      .getConfiguration()
      .update('acadus.mcp.braveMode', undefined, vscode.ConfigurationTarget.Global);
    const asked = await call('acadus_regenerate_all_stale');
    assert.equal(asked.isError, true);
    assert.ok(window.messages.some((m) => m.modal));
    answer = 'Allow';
  });

  it('changes a VS Code setting through acadus_update_setting and echoes the Kotlin spelling', async () => {
    const result = await call('acadus_update_setting', { key: 'latexEngine', value: 'xelatex' });
    assert.equal(result.isError, false, result.text);
    assert.equal(result.json.value, 'XELATEX');
    const bad = await call('acadus_update_setting', { key: 'executionTimeoutSeconds', value: '0' });
    assert.equal(bad.isError, true);
    assert.match(bad.text, /integer from/);
    await call('acadus_update_setting', { key: 'latexEngine', value: 'latexmk' });
  });

  it('connects Claude Code in its local scope without a committed .mcp.json', async function () {
    this.timeout(30_000);
    window.messages.length = 0;
    await vscode.commands.executeCommand('acadus.mcp.connectAgents');
    const config = JSON.parse(await readFile(path.join(claudeDir!, '.claude.json'), 'utf8')) as {
      projects: Record<
        string,
        {
          mcpServers: Record<
            string,
            { type: string; url: string; headers: Record<string, string> }
          >;
        }
      >;
    };
    const entry = Object.values(config.projects)[0]?.mcpServers['acadus'];
    assert.ok(entry, JSON.stringify(config));
    assert.equal(entry.type, 'http');
    assert.equal(entry.url, endpoint().url);
    assert.equal(entry.headers['Authorization'], `Bearer ${endpoint().token}`);
    const folder = vscode.workspace.workspaceFolders![0]!.uri;
    await assert.rejects(
      Promise.resolve(vscode.workspace.fs.stat(vscode.Uri.joinPath(folder, '.mcp.json'))),
    );
  });

  it('rotates the token: the old one stops working and the new one is published', async function () {
    this.timeout(30_000);
    const old = endpoint().token;
    window.messages.length = 0;
    await vscode.commands.executeCommand('acadus.mcp.rotateToken');
    await waitFor(() => endpoint().token !== old, 10_000);
    await assert.rejects(connect(old));
    const client = await connect();
    assert.equal((await client.listTools()).tools.length, 88);
    const collection = api().shell.context.environmentVariableCollection;
    assert.equal(collection.get(ACADUS_MCP_TOKEN_ENV)?.value, endpoint().token);
  });
});
