import * as assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import * as vscode from 'vscode';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import pkg from '../../package.json';
import { collect, getExtension, sleep, waitFor } from './util';

describe('in a folder without .acadus/manifest.yaml', () => {
  it('stays inactive after startup', async () => {
    const extension = getExtension();
    // Give the host time to evaluate activation events. workspaceContains is checked at startup.
    await sleep(3_000);
    assert.equal(extension.isActive, false);
  });

  it('contributes the Initialize command and the welcome content for the empty state (decision L6)', () => {
    const commands = pkg.contributes.commands.map((c) => c.command);
    assert.ok(commands.includes('acadus.initializeProject'));
    const welcome = pkg.contributes.viewsWelcome.find(
      (w) => w.view === 'acadus.provenance' && w.when.includes('!acadus.hasManifest'),
    );
    assert.ok(welcome?.contents.includes('command:acadus.initializeProject'));
    assert.ok(welcome?.contents.includes('command:acadus.knowledgeBase.setUp'));
  });

  it('activates when one of its commands runs, and then does nothing in the background', async () => {
    const extension = getExtension();
    const started = performance.now();
    await vscode.commands.executeCommand('acadus.showLog');
    const elapsedMs = Math.round(performance.now() - started);
    await waitFor(() => extension.isActive, 10_000);
    const api = extension.exports;
    console.log(
      `ACTIVATION_TIME by command: activate()=${api.activationMs} ms, ` +
        `executeCommand including activation=${elapsedMs} ms`,
    );
    assert.equal(api.version, pkg.version);
    const { shell } = api;
    await shell.workspaces.ready;
    assert.equal(shell.workspaces.list().length, 0, 'no workspace is tracked without a manifest');
    const [folder] = shell.workspaces.describe().folders;
    assert.ok(folder);
    assert.equal(folder.hasManifest, false);
    assert.equal(folder.tracked, false, 'no file listener runs');
    assert.equal(shell.contextKeys.get('acadus.hasManifest'), false);
    assert.equal(api.statusBar().visible, false);
  });

  it('serves the MCP tools before setup: Initialize works and the others say the project is not set up (decision L21)', async function () {
    this.timeout(30_000);
    const { shell } = getExtension().exports;
    await waitFor(() => shell.platform.mcp.current() !== undefined, 15_000);
    const endpoint = shell.platform.mcp.current();
    assert.ok(endpoint);
    const client = new Client({ name: 'inactive-suite', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(endpoint.url), {
        requestInit: { headers: { Authorization: `Bearer ${endpoint.token}` } },
      }),
    );
    try {
      const call = async (name: string, args: Record<string, unknown> = {}) => {
        const result = await client.callTool({ name, arguments: args });
        const text = (result.content as { text: string }[])[0]?.text ?? '';
        return { isError: result.isError === true, text };
      };
      assert.equal((await client.listTools()).tools.length, 84);
      const status = JSON.parse((await call('acadus_status')).text) as {
        acadusEnabled: boolean;
        nextSteps: string[];
      };
      assert.equal(status.acadusEnabled, false);
      assert.match(status.nextSteps.join('\n'), /acadus_initialize_project/);
      for (const tool of ['acadus_list_producers', 'acadus_list_artifacts', 'acadus_list_runs']) {
        const refused = await call(tool);
        assert.equal(refused.isError, true, tool);
        assert.match(refused.text, /not an Acadus project yet/, tool);
      }
      const dry = await call('acadus_initialize_project', { dryRun: true });
      assert.equal(dry.isError, false, dry.text);
      assert.ok(
        (JSON.parse(dry.text) as { created: string[] }).created.some((p) =>
          p.includes('manifest.yaml'),
        ),
      );
      assert.equal(shell.workspaces.list().length, 0, 'a dry run creates nothing');
    } finally {
      await client.close();
    }
  });

  it('builds a container on demand for Initialize, which watches nothing and reports no events', async () => {
    const { shell } = getExtension().exports;
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    const workspace = await shell.workspaces.ensure(folder);
    assert.equal(workspace.root, folder.uri.fsPath);
    assert.equal(shell.workspaces.list().length, 0, 'an on-demand container is not tracked');
    const changes = collect(workspace.platform.events, 'filesChanged');
    try {
      await writeFile(vscode.Uri.joinPath(folder.uri, 'a.py').fsPath, 'x = 1\n');
      await writeFile(
        vscode.Uri.joinPath(folder.uri, 'paper.tex').fsPath,
        '\\documentclass{article}\n',
      );
      await sleep(1_500);
      assert.deepEqual(changes.items, [], 'no file events without a manifest');
    } finally {
      changes.dispose();
    }
  });

  it('offers the knowledge base commands for a knowledge base in the folder, without tracking the folder', async () => {
    const { shell } = getExtension().exports;
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    const workspace = await shell.workspaces.ensure(folder);
    const literature = vscode.Uri.joinPath(folder.uri, 'literature').fsPath;
    await mkdir(literature, { recursive: true });
    await writeFile(`${literature}/acadus-kb.toml`, '[kb]\nname = "papers"\n');
    try {
      workspace.platform.events.emit('knowledgeBaseChanged');
      await waitFor(() => shell.contextKeys.get('acadus.kbPresent') === true, 8_000);
      assert.equal(shell.workspaces.list().length, 0, 'the folder is still no Acadus project');
      assert.equal(shell.contextKeys.get('acadus.hasManifest'), false);
    } finally {
      await rm(literature, { recursive: true, force: true });
      workspace.platform.events.emit('knowledgeBaseChanged');
    }
  });

  it('starts tracking within seconds when a manifest appears', async () => {
    const { shell } = getExtension().exports;
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    const events: string[] = [];
    const subscription = shell.workspaces.onDidChange((change) => {
      for (const workspace of change.added) events.push(`added ${workspace.name}`);
    });
    try {
      await mkdir(vscode.Uri.joinPath(folder.uri, '.acadus').fsPath, { recursive: true });
      await waitFor(() => shell.contextKeys.get('acadus.hasAcadusDir') === true, 8_000);
      assert.equal(
        shell.contextKeys.get('acadus.hasManifest'),
        false,
        'a bare .acadus does not count',
      );
      assert.equal(shell.workspaces.list().length, 0);
      await writeFile(
        vscode.Uri.joinPath(folder.uri, '.acadus', 'manifest.yaml').fsPath,
        'version: 1\nproducers: []\n',
      );
      await waitFor(() => shell.workspaces.list().length === 1, 8_000);
      assert.equal(shell.contextKeys.get('acadus.hasManifest'), true);
      assert.deepEqual(events, [`added ${folder.name}`]);
      assert.equal(shell.workspaces.describe().folders[0]?.tracked, true);
      assert.equal(getExtension().exports.statusBar().visible, true);
      // The same container that Initialize used is now the tracked one.
      assert.equal(shell.workspaces.list()[0]?.root, folder.uri.fsPath);
    } finally {
      subscription.dispose();
    }
  });
});
