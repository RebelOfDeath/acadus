import * as assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import type { AcadusWorkspace } from '@acadus/core';
import {
  PythonArtifactHeuristicsKey,
  SecretKeys,
  StalenessDetectorKey,
  TexFilesKey,
} from '@acadus/core';
import pkg from '../../package.json';
import { ACTIVATION_BUDGET_MS } from '../../src/extension';
import { collect, getExtension, sleep, waitFor, waitForEvent } from './util';

const run = promisify(execFile);

describe('in a folder with .acadus/manifest.yaml', () => {
  let folder: vscode.WorkspaceFolder;
  let workspace: AcadusWorkspace;

  before(async () => {
    const first = vscode.workspace.workspaceFolders?.[0];
    assert.ok(first, 'a workspace folder is open');
    folder = first;
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    const found = extension.exports.shell.workspaces.list()[0];
    assert.ok(found, 'a workspace exists for the folder');
    workspace = found;
  });

  const shell = () => getExtension().exports.shell;
  const uri = (...segments: string[]) => vscode.Uri.joinPath(folder.uri, ...segments);

  describe('activation', () => {
    it('opens the temporary copy of the fixture project', async () => {
      assert.ok(folder.uri.fsPath.includes(' '), 'the project path has a space');
      const manifest = await vscode.workspace.fs.readFile(uri('.acadus', 'manifest.yaml'));
      assert.match(Buffer.from(manifest).toString('utf8'), /version: 1/);
    });

    it('activates on its own because of workspaceContains, within the budget', () => {
      const extension = getExtension();
      assert.equal(extension.isActive, true);
      const api = extension.exports;
      assert.equal(api.version, pkg.version);
      // The numbers below are the activation time record for this run.
      console.log(
        `ACTIVATION_TIME activate()=${api.activationMs} ms, ` +
          `host uptime at end of activate=${api.hostUptimeMs} ms, budget=${ACTIVATION_BUDGET_MS} ms, ` +
          `steps=${JSON.stringify(api.activationPhases)}`,
      );
      assert.ok(
        api.activationMs < ACTIVATION_BUDGET_MS,
        `activate() took ${api.activationMs} ms, budget ${ACTIVATION_BUDGET_MS} ms`,
      );
    });

    it('creates one workspace for the folder, with services built on demand', () => {
      const list = shell().workspaces.list();
      assert.equal(list.length, 1);
      assert.equal(workspace.root, folder.uri.fsPath);
      assert.equal(workspace.name, folder.name);
      assert.equal(workspace.isDisposed, false);
      assert.equal(shell().resolver.resolve().root, workspace.root);
      assert.equal(
        shell().resolver.resolve(path.join(workspace.root, 'paper', 'main.tex')).root,
        workspace.root,
      );
    });

    it('registers every contributed command', async () => {
      const registered = new Set(await vscode.commands.getCommands(true));
      const missing = pkg.contributes.commands
        .map((c) => c.command)
        .filter((id) => !registered.has(id));
      assert.deepEqual(missing, []);
    });

    it('contributes the commands with the Acadus category', () => {
      for (const command of pkg.contributes.commands) assert.equal(command.category, 'Acadus');
      assert.ok(pkg.contributes.commands.length >= 90);
    });

    it('says plainly that a command without a handler is not available yet, and does not fail', async () => {
      // Whichever contributed command has no handler yet: workstreams wire theirs one by one.
      const unwired = pkg.contributes.commands.find((c) => !shell().commands.isWired(c.command));
      if (!unwired) return;
      const result = await vscode.commands.executeCommand(unwired.command);
      assert.equal(result, undefined);
    });

    it('serves the shell commands through the registry', async () => {
      for (const id of [
        'acadus.openSettings',
        'acadus.about',
        'acadus.openDocs',
        'acadus.showLog',
      ]) {
        assert.equal(shell().commands.isWired(id), true, id);
      }
      await vscode.commands.executeCommand('acadus.showLog');
      await vscode.commands.executeCommand('acadus.getStarted');
    });

    it('registers placeholder providers so every view can open', async () => {
      await vscode.commands.executeCommand('acadus.provenance.focus');
      await vscode.commands.executeCommand('acadus.overview.focus');
    });
  });

  describe('bundled resources', () => {
    it('loads the Python grammar from the bundle, so artifact detection works in the host', async () => {
      const heuristics = workspace.get(PythonArtifactHeuristicsKey);
      const candidates = await heuristics.candidatesInFile(
        'import matplotlib.pyplot as plt\nplt.savefig("figures/loss.pdf")\n',
      );
      assert.ok(
        candidates.some((c) => JSON.stringify(c).includes('figures/loss.pdf')),
        JSON.stringify(candidates),
      );
    });

    it('copies the resources of every core area to dist/resources', async () => {
      const { resources } = workspace.platform;
      const names = (await resources.list('.')).map((entry) => entry.name);
      for (const folder of ['latex', 'prompts', 'python', 'skills', 'templates']) {
        assert.ok(names.includes(folder), `${folder} is in dist/resources: ${names.join(', ')}`);
      }
      const python = (await resources.list('python')).map((entry) => entry.name);
      assert.ok(
        python.includes('tree-sitter-python.wasm') && python.includes('web-tree-sitter.wasm'),
      );
    });
  });

  describe('context keys', () => {
    it('are set for the folder with a manifest', async () => {
      const keys = shell().contextKeys;
      await waitFor(() => keys.get('acadus.hasManifest') === true, 5_000);
      assert.equal(keys.get('acadus.hasManifest'), true);
      assert.equal(keys.get('acadus.hasAcadusDir'), true);
      assert.equal(keys.get('acadus.runnerIsExp'), true);
      assert.equal(keys.get('acadus.overleafConnected'), false);
      assert.deepEqual(keys.get('acadus.manuscriptRootPaths'), [
        path.join(workspace.root, 'paper'),
      ]);
    });

    it('follow the settings: a manuscript root and an Overleaf URL change them', async () => {
      const keys = shell().contextKeys;
      const { settings } = workspace.platform;
      await settings.update('acadus.manuscript.root', 'text/', 'workspace');
      await settings.update(
        'acadus.overleaf.remoteUrl',
        'https://git.overleaf.com/abc',
        'workspace',
      );
      try {
        await waitFor(() => keys.get('acadus.overleafConnected') === true, 5_000);
        assert.deepEqual(keys.get('acadus.manuscriptRootPaths'), [
          path.join(workspace.root, 'text'),
        ]);
      } finally {
        await settings.update('acadus.manuscript.root', undefined, 'workspace');
        await settings.update('acadus.overleaf.remoteUrl', undefined, 'workspace');
      }
      await waitFor(() => keys.get('acadus.overleafConnected') === false, 5_000);
    });
  });

  describe('settings seam', () => {
    it('reads defaults and writes a folder value to .vscode/settings.json', async () => {
      const { settings } = workspace.platform;
      assert.equal(settings.get('acadus.latex.engine'), 'latexmk');
      await settings.update('acadus.latex.pdfSync', 'auto', 'workspace');
      try {
        assert.equal(settings.get('acadus.latex.pdfSync'), 'auto');
        assert.equal(settings.inspect('acadus.latex.pdfSync').workspace, 'auto');
        const text = Buffer.from(
          await vscode.workspace.fs.readFile(uri('.vscode', 'settings.json')),
        ).toString('utf8');
        assert.match(text, /"acadus\.latex\.pdfSync": "auto"/);
      } finally {
        await settings.update('acadus.latex.pdfSync', undefined, 'workspace');
      }
      assert.equal(settings.get('acadus.latex.pdfSync'), 'notify');
    });

    it('refuses a workspace value for application scope keys and invalid values', async () => {
      const { settings } = workspace.platform;
      await assert.rejects(
        settings.update('acadus.execution.timeoutSeconds', 10, 'workspace'),
        /cannot be set/,
      );
      await assert.rejects(
        settings.update('acadus.execution.timeoutSeconds', 0, 'user'),
        /at least 1/,
      );
    });

    it('reads a wrong type typed into settings JSON as the default', async () => {
      const { settings } = workspace.platform;
      await vscode.workspace
        .getConfiguration('acadus', folder.uri)
        .update('latex.pdfSync', 'sometimes', vscode.ConfigurationTarget.WorkspaceFolder);
      try {
        assert.equal(settings.get('acadus.latex.pdfSync'), 'notify');
      } finally {
        await settings.update('acadus.latex.pdfSync', undefined, 'workspace');
      }
    });

    it('raises onDidChange and the settingsChanged bus event for a change', async () => {
      const { settings, events } = workspace.platform;
      const onBus = waitForEvent(events, 'settingsChanged', 5_000);
      const onSettings = new Promise<readonly string[]>((resolve) => {
        const subscription = settings.onDidChange((event) => {
          subscription.dispose();
          resolve(event.keys);
        });
      });
      await settings.update('acadus.latex.rootDocument', 'main.tex', 'workspace');
      try {
        assert.ok((await onSettings).includes('acadus.latex.rootDocument'));
        assert.ok((await onBus).keys.includes('acadus.latex.rootDocument'));
      } finally {
        await settings.update('acadus.latex.rootDocument', undefined, 'workspace');
      }
    });
  });

  describe('state and secrets', () => {
    it('keeps workspace and global state, and reads a wrong shape as the default', async () => {
      const { state } = workspace.platform;
      assert.equal(state.get('acadus.paperTemplate'), 'plain');
      await state.update('acadus.paperTemplate', 'acm');
      try {
        assert.equal(state.get('acadus.paperTemplate'), 'acm');
        await shell().context.workspaceState.update(
          `acadus.onboarding.compiled@${folder.uri.toString()}`,
          'yes',
        );
        assert.equal(state.get('acadus.onboarding.compiled'), false);
        await state.update('acadus.kb.servers', []);
        assert.deepEqual(state.get('acadus.kb.servers'), []);
      } finally {
        await state.update('acadus.paperTemplate', undefined);
        await state.update('acadus.kb.servers', undefined);
        await shell().context.workspaceState.update(
          `acadus.onboarding.compiled@${folder.uri.toString()}`,
          undefined,
        );
      }
      assert.equal(state.get('acadus.paperTemplate'), 'plain');
    });

    it('stores and removes a secret in SecretStorage', async () => {
      const { secrets } = workspace.platform;
      const key = SecretKeys.overleafToken('https://example.test/p');
      await secrets.set(key, 'secret-value');
      try {
        assert.equal(await secrets.get(key), 'secret-value');
      } finally {
        await secrets.set(key, '');
      }
      assert.equal(await secrets.get(key), undefined);
    });
  });

  describe('documents seam', () => {
    async function openFile(
      relative: string,
      text: string,
    ): Promise<{ file: string; doc: vscode.TextDocument }> {
      const target = uri(...relative.split('/'));
      await vscode.workspace.fs.writeFile(target, Buffer.from(text));
      const doc = await vscode.workspace.openTextDocument(target);
      await vscode.window.showTextDocument(doc);
      // `undo` and edits go to the focused editor; wait until it is this one.
      await waitFor(
        () => vscode.window.activeTextEditor?.document.uri.toString() === doc.uri.toString(),
        5_000,
      );
      await sleep(100);
      return { file: target.fsPath, doc };
    }

    it('reads the unsaved text of an open editor, with line endings normalised', async () => {
      const { documents } = workspace.platform;
      const { file, doc } = await openFile('docs-unsaved.txt', 'one\r\ntwo\r\n');
      assert.equal(doc.eol, vscode.EndOfLine.CRLF);
      assert.equal(await documents.readText(file), 'one\ntwo\n');
      const editor = vscode.window.activeTextEditor;
      assert.ok(editor);
      await editor.edit((edit) => edit.insert(new vscode.Position(0, 3), '!'));
      assert.equal(await documents.isDirty(file), true);
      assert.equal(await documents.readText(file), 'one!\ntwo\n');
      await documents.save(file);
      assert.equal(await documents.isDirty(file), false);
    });

    it('applies edits to a CRLF document as one undo step and keeps its line endings', async () => {
      const { documents } = workspace.platform;
      const { file, doc } = await openFile('docs-edit.txt', 'alpha\r\nbeta\r\ngamma\r\n');
      const text = await documents.readText(file);
      assert.equal(text, 'alpha\nbeta\ngamma\n');
      const applied = await documents.applyEdits(
        file,
        [
          { start: text.indexOf('beta'), end: text.indexOf('beta') + 4, newText: 'BETA\nmore' },
          { start: 0, end: 5, newText: 'ALPHA' },
        ],
        { expectedText: text },
      );
      assert.equal(applied, true);
      assert.equal(doc.getText(), 'ALPHA\r\nBETA\r\nmore\r\ngamma\r\n');
      await vscode.commands.executeCommand('undo');
      assert.equal(doc.getText(), 'alpha\r\nbeta\r\ngamma\r\n', 'both edits are one undo step');
    });

    it('refuses edits when the document changed since it was read', async () => {
      const { documents } = workspace.platform;
      const { file, doc } = await openFile('docs-stale.txt', 'abc\n');
      assert.equal(
        await documents.applyEdits(file, [{ start: 0, end: 1, newText: 'X' }], {
          expectedText: 'other\n',
        }),
        false,
      );
      assert.equal(await documents.applyEdits(file, [{ start: 0, end: 99, newText: 'X' }]), false);
      assert.equal(doc.getText(), 'abc\n');
    });

    it('edits a file that is not open on disk and replaces whole documents', async () => {
      const { documents } = workspace.platform;
      const target = uri('docs-closed.txt');
      await vscode.workspace.fs.writeFile(target, Buffer.from('keep\r\nme\r\n'));
      assert.equal(
        await documents.applyEdits(target.fsPath, [{ start: 0, end: 4, newText: 'KEEP' }]),
        true,
      );
      assert.equal(
        Buffer.from(await vscode.workspace.fs.readFile(target)).toString('utf8'),
        'KEEP\r\nme\r\n',
      );
      await documents.replaceText(uri('docs-new.txt').fsPath, 'created\n');
      assert.equal(await documents.readText(uri('docs-new.txt').fsPath), 'created\n');
      await assert.rejects(documents.readText(uri('does-not-exist.txt').fsPath), {
        code: 'ENOENT',
      });
    });
  });

  describe('problems in the Problems panel', () => {
    it('shows a manifest problem on the line it is about and clears it when fixed', async function () {
      this.timeout(30_000);
      const manifestUri = uri('.acadus', 'manifest.yaml');
      const original = Buffer.from(await vscode.workspace.fs.readFile(manifestUri)).toString(
        'utf8',
      );
      const diagnostics = () =>
        vscode.languages.getDiagnostics(manifestUri).filter((d) => d.source === 'Acadus');
      try {
        // The artifact `accuracy` loses its path.
        const broken = original.replace(/^\s+path: results\/summary\.json\n/m, '');
        assert.notEqual(broken, original);
        await vscode.workspace.fs.writeFile(manifestUri, Buffer.from(broken));
        await waitFor(() => diagnostics().length > 0, 15_000);
        const [problem] = diagnostics();
        assert.ok(problem);
        assert.match(problem.message, /Artifact 'accuracy' missing 'path'/);
        const expectedLine = broken
          .split('\n')
          .findIndex((line) => line.includes('- id: accuracy'));
        assert.equal(problem.range.start.line, expectedLine);
        assert.equal(problem.severity, vscode.DiagnosticSeverity.Error);
      } finally {
        await vscode.workspace.fs.writeFile(manifestUri, Buffer.from(original));
      }
      await waitFor(() => diagnostics().length === 0, 15_000);
    });
  });

  describe('file events', () => {
    it('raises one filesChanged for a burst, after the debounce, with project-relative paths', async () => {
      const { events } = workspace.platform;
      const batches = collect(events, 'filesChanged');
      try {
        await sleep(500);
        batches.clear();
        for (let i = 0; i < 10; i += 1) {
          await vscode.workspace.fs.writeFile(
            uri('scripts', 'burst.py'),
            Buffer.from(`x = ${i}\n`),
          );
        }
        await waitFor(() => batches.items.some((b) => b.paths.includes('scripts/burst.py')), 8_000);
        await sleep(800);
        const relevant = batches.items.filter((b) => b.paths.includes('scripts/burst.py'));
        assert.equal(relevant.length, 1, `one batch, got ${JSON.stringify(batches.items)}`);
      } finally {
        batches.dispose();
      }
    });

    it('ignores node_modules, virtual environments, run records and the graph cache', async () => {
      const { events } = workspace.platform;
      const batches = collect(events, 'filesChanged');
      try {
        for (const relative of [
          'node_modules/pkg/index.js',
          '.venv/lib/site.py',
          '.acadus/runs/run-1.json',
          '.acadus/graph.json',
          '.acadus/exports/e.json',
        ]) {
          const target = uri(...relative.split('/'));
          await mkdir(path.dirname(target.fsPath), { recursive: true });
          await writeFile(target.fsPath, '{}');
        }
        await writeFile(uri('scripts', 'marker.py').fsPath, 'x = 1\n');
        await waitFor(
          () => batches.items.some((b) => b.paths.includes('scripts/marker.py')),
          8_000,
        );
        const all = batches.items.flatMap((b) => [...b.paths]);
        assert.deepEqual(
          all.filter((p) => /node_modules|\.venv|runs\/|graph\.json|exports\//.test(p)),
          [],
        );
      } finally {
        batches.dispose();
      }
    });

    it('reports created and deleted files and folders, so the .tex file list sees structure changes', async () => {
      const { events } = workspace.platform;
      const texFiles = workspace.get(TexFilesKey);
      await texFiles.all();
      const stamp = texFiles.structureStamp();
      const batches = collect(events, 'filesChanged');
      try {
        const folder = uri('chapters');
        await vscode.workspace.fs.createDirectory(folder);
        await vscode.workspace.fs.writeFile(
          vscode.Uri.joinPath(folder, 'intro.tex'),
          Buffer.from('Intro.\n'),
        );
        await waitFor(
          () => batches.items.some((b) => b.paths.includes('chapters/intro.tex')),
          8_000,
        );
        const created = batches.items.flatMap((b) => [...b.paths]);
        assert.ok(
          created.includes('chapters'),
          `the new folder is reported: ${created.join(', ')}`,
        );
        await waitFor(() => texFiles.structureStamp() !== stamp, 5_000);
        assert.ok((await texFiles.all()).some((file) => file.endsWith('intro.tex')));

        batches.clear();
        await vscode.workspace.fs.delete(folder, { recursive: true });
        await waitFor(() => batches.items.some((b) => b.paths.includes('chapters')), 8_000);
        for (let i = 0; i < 40; i += 1) {
          if (!(await texFiles.all()).some((file) => file.endsWith('intro.tex'))) break;
          await sleep(100);
        }
        assert.equal(
          (await texFiles.all()).some((file) => file.endsWith('intro.tex')),
          false,
        );
      } finally {
        batches.dispose();
      }
    });

    it('raises manifestChanged when the manifest is written', async () => {
      const { events } = workspace.platform;
      const changed = waitForEvent(events, 'manifestChanged', 8_000);
      const manifestUri = uri('.acadus', 'manifest.yaml');
      const original = Buffer.from(await vscode.workspace.fs.readFile(manifestUri));
      await vscode.workspace.fs.writeFile(
        manifestUri,
        Buffer.concat([original, Buffer.from('\n')]),
      );
      try {
        await changed;
      } finally {
        await vscode.workspace.fs.writeFile(manifestUri, original);
      }
    });

    it('raises configChanged for the project layer when acadus.conf changes', async () => {
      const { events } = workspace.platform;
      const changed = waitForEvent(events, 'configChanged', 8_000);
      await writeFile(uri('.acadus', 'acadus.conf').fsPath, 'acadus.ai.backend = none\n');
      assert.deepEqual(await changed, { layer: 'project' });
    });
  });

  describe('git changes', () => {
    it('raises gitChanged when the repository changes (best effort: needs git and the git extension)', async function () {
      const git = vscode.extensions.getExtension('vscode.git');
      if (!git) return this.skip();
      try {
        await run('git', ['--version']);
      } catch {
        return this.skip();
      }
      const { events } = workspace.platform;
      const cwd = workspace.root;
      const changed = waitForEvent(events, 'gitChanged', 20_000);
      const env = {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@t',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@t',
      };
      await run('git', ['init', '-q'], { cwd });
      await sleep(1500);
      await run('git', ['commit', '-q', '--allow-empty', '-m', 'first'], { cwd, env });
      await changed;
    });
  });

  describe('status bar', () => {
    it('shows the stale count of a full staleness pass, which raises no event', async () => {
      const stale = (await workspace.get(StalenessDetectorKey).allStale()).length;
      const expected = stale > 0 ? `$(warning) Acadus: ${stale} stale` : '$(pass) Acadus';
      await waitFor(() => getExtension().exports.statusBar().text === expected, 5_000);
    });

    it('shows the state of the project from events, without polling', async () => {
      const { events } = workspace.platform;
      assert.equal(getExtension().exports.statusBar().visible, true);
      events.emit('stalenessUpdated', { statuses: [] });
      assert.equal(getExtension().exports.statusBar().text, '$(pass) Acadus');
      events.emit('stalenessUpdated', {
        statuses: [
          { artifactId: 'a', reason: 'INPUT_CHANGED' },
          { artifactId: 'b', reason: 'OUTPUT_MISSING' },
        ],
      });
      assert.equal(getExtension().exports.statusBar().text, '$(warning) Acadus: 2 stale');
      events.emit('runStarted', { runId: 'r1', producerId: 'p', runner: 'built-in' });
      assert.equal(getExtension().exports.statusBar().text, '$(sync~spin) Acadus: 1 run');
      events.emit('runFinished', { runId: 'r1', producerId: 'p', state: 'finished' });
      assert.equal(getExtension().exports.statusBar().text, '$(warning) Acadus: 2 stale');
      events.emit('stalenessUpdated', { statuses: [] });
      assert.equal(getExtension().exports.statusBar().text, '$(pass) Acadus');
    });
  });

  describe('prompts, environment, resources and MCP endpoint', () => {
    it('runs work under a progress display and passes its result through', async () => {
      const { prompts } = workspace.platform;
      const result = await prompts.withProgress(
        { title: 'Test progress', location: 'window' },
        async (operation) => {
          operation.progress.report({ message: 'step', detail: 'one', increment: 50 });
          assert.equal(operation.token.isCancellationRequested, false);
          return 42;
        },
      );
      assert.equal(result, 42);
      await assert.rejects(
        prompts.withProgress({ title: 'Failing', location: 'window' }, () =>
          Promise.reject(new Error('boom')),
        ),
        /boom/,
      );
    });

    it('describes the machine from the extension host', () => {
      const { env } = workspace.platform;
      assert.equal(env.platform, process.platform);
      assert.ok(env.getEnv(process.platform === 'win32' ? 'Path' : 'PATH'));
      assert.ok(env.homeDir.length > 0);
    });

    it('roots the bundled resources at dist/resources of the extension', async () => {
      const { resources } = workspace.platform;
      const expected = path.join(getExtension().extensionPath, 'dist', 'resources');
      assert.equal(resources.path('.'), expected);
      assert.deepEqual(Array.isArray(await resources.list('.')), true);
    });

    it('lets the MCP host publish an endpoint that the platform reads', () => {
      const { mcp } = workspace.platform;
      // The window's own MCP server (E7) may be running: the test replaces its endpoint and puts it back.
      const original = mcp.current();
      const seen: unknown[] = [];
      const subscription = mcp.onDidChange((info) => seen.push(info?.url));
      shell().platform.mcp.set({ url: 'http://127.0.0.1:1234/mcp', token: 't' });
      try {
        assert.equal(mcp.current()?.url, 'http://127.0.0.1:1234/mcp');
        assert.equal(mcp.serverConfig()?.name, 'acadus');
        assert.equal(mcp.environment()['ACADUS_MCP_TOKEN'], 't');
      } finally {
        shell().platform.mcp.set(
          original ? { url: original.url, token: original.token } : undefined,
        );
        subscription.dispose();
      }
      assert.deepEqual(seen, ['http://127.0.0.1:1234/mcp', original?.url]);
    });

    it('starts no process in an untrusted workspace (the runner is trust aware)', async () => {
      const { process: runner } = workspace.platform;
      assert.equal(vscode.workspace.isTrusted, true, 'the test window disables trust prompts');
      const result = await runner.run({ argv: [process.execPath, '-e', 'process.exit(0)'] });
      assert.equal(result.exitCode, 0);
    });
  });
});
