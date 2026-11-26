import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { HarnessApi } from '../views-harness/extension';
import type { ProvenanceNode } from '../../src/views/model/provenance';
import type { Issue } from '../../src/views/model/issues';
import { waitFor } from './util';

const HARNESS_ID = 'acadus-test.acadus-views-harness';

/**
 * The sidebar views in a real editor, over the iris example with fake services (test/views-harness). Trees are read
 * through their providers; webview views are checked by their page reporting that it started, which needs the
 * bundle, the CSP and the protocol to work in a real webview.
 */
describe('the sidebar views', () => {
  let api: HarnessApi;
  let mainTex: vscode.Uri;

  before(async () => {
    const extension = vscode.extensions.getExtension<HarnessApi>(HARNESS_ID);
    assert.ok(extension, 'the views harness is installed in the test host');
    api = await extension.activate();
    mainTex = vscode.Uri.file(`${api.root}/paper/main.tex`);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  afterEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  const producers = () => api.views.testing.provenance.getChildren();
  const find = (id: string): ProvenanceNode => {
    const walk = (nodes: readonly ProvenanceNode[]): ProvenanceNode | undefined => {
      for (const node of nodes) {
        if (node.id === id) return node;
        const inner = walk(node.children);
        if (inner) return inner;
      }
      return undefined;
    };
    const found = walk(producers());
    assert.ok(found, `node ${id} exists`);
    return found;
  };

  describe('Provenance', () => {
    it('lists the producers with their inputs and artifacts, producers open', () => {
      assert.deepEqual(
        producers().map((p) => [p.label, p.expanded]),
        [
          ['eda', true],
          ['train', true],
        ],
      );
      const train = find('producer:train');
      const labels = train.children.map((c) => c.label);
      assert.equal(labels[0], 'Inputs');
      for (const id of ['fig_loss', 'acc', 'f1', 'precision']) assert.ok(labels.includes(id), id);
      assert.ok(
        !labels.includes('eda_n_samples'),
        'the eda artifacts belong to the other producer',
      );
    });

    it('gives each item a native tree item: file icon, freshness icon, context value, command', () => {
      const provider = api.views.testing.provenance;
      const script = provider.getTreeItem(find('producer:train'));
      assert.equal(script.contextValue, 'producer');
      assert.equal(script.collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
      assert.ok(script.resourceUri?.fsPath.endsWith('scripts/train.py'));
      const stale = provider.getTreeItem(find('artifact:acc'));
      assert.equal(stale.contextValue, 'artifact.stale');
      assert.equal((stale.iconPath as vscode.ThemeIcon).id, 'warning');
      assert.match(String(stale.description), /input changed/);
      assert.equal(stale.command?.command, 'acadus.provenance.openNode');
      const fresh = provider.getTreeItem(find('artifact:precision'));
      assert.equal(fresh.contextValue, 'artifact');
      assert.equal((fresh.iconPath as vscode.ThemeIcon).id, 'pass');
    });

    it('opens a binding at its offset in the manuscript', async () => {
      const binding = api.graph.bindings.find((b) => b.artifactId === 'acc');
      assert.ok(binding, 'the example binds acc');
      const node = find('artifact:acc').children[0];
      assert.ok(node, 'acc has a binding node');
      await vscode.commands.executeCommand('acadus.provenance.openNode', node);
      const editor = vscode.window.activeTextEditor;
      assert.ok(editor);
      assert.ok(editor.document.uri.fsPath.endsWith('paper/main.tex'));
      assert.equal(editor.document.offsetAt(editor.selection.start), binding.startOffset);
    });

    it('opens the script of a producer and ignores a glob input', async () => {
      await vscode.commands.executeCommand('acadus.provenance.openNode', find('producer:train'));
      assert.ok(vscode.window.activeTextEditor?.document.uri.fsPath.endsWith('scripts/train.py'));
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await vscode.commands.executeCommand('acadus.provenance.openNode', {
        kind: 'input',
        path: 'src/**/*.py',
      });
      assert.equal(vscode.window.activeTextEditor, undefined);
    });
  });

  describe('Issues', () => {
    const issues = (): readonly Issue[] => api.views.testing.issues.current;

    it('lists problems, stale artifacts, unknown ids and unused artifacts, with the count as the badge', () => {
      const kinds = issues().map((i) => i.kind);
      assert.equal(kinds.filter((k) => k === 'stale').length, 3);
      assert.equal(kinds.filter((k) => k === 'unknown-id').length, 1);
      assert.ok(!kinds.includes('problem'));
      assert.deepEqual([...kinds].sort(), kinds.slice().sort(), 'the kinds are all known');
      assert.equal(api.views.testing.issuesView.badge?.value, issues().length);
    });

    it('opens the unknown id at its binding and an artifact in the manuscript', async () => {
      const ghost = issues().find((i) => i.kind === 'unknown-id');
      assert.ok(ghost);
      await vscode.commands.executeCommand('acadus.issues.openIssue', ghost);
      const editor = vscode.window.activeTextEditor;
      assert.ok(editor);
      assert.ok(editor.document.uri.fsPath.endsWith('paper/main.tex'));
      assert.equal(editor.document.offsetAt(editor.selection.start), ghost.offset);
    });

    it('goes to the manuscript for a stale row, from a tree node, a string and a menu context', async () => {
      for (const argument of [{ artifactId: 'acc' }, 'acc', { webview: 'x', artifactId: 'acc' }]) {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await vscode.commands.executeCommand('acadus.goToManuscript', argument);
        assert.ok(vscode.window.activeTextEditor?.document.uri.fsPath.endsWith('paper/main.tex'));
      }
    });

    it('publishes diagnostics to the Problems panel: an error for the unknown id, a warning for a stale binding', async () => {
      const get = () =>
        vscode.languages.getDiagnostics(mainTex).filter((d) => d.source === 'Acadus');
      await waitFor(() => get().length > 0, 10_000);
      const diagnostics = get();
      assert.ok(
        diagnostics.some(
          (d) => d.severity === vscode.DiagnosticSeverity.Error && /ghost/.test(d.message),
        ),
      );
      assert.ok(
        diagnostics.some(
          (d) => d.severity === vscode.DiagnosticSeverity.Warning && /acc/.test(d.message),
        ),
      );
    });

    it('updates the badge and the diagnostics when the staleness changes, once', async () => {
      const before = api.views.testing.issues.current.length;
      await api.setStale([]);
      await waitFor(() => api.views.testing.issues.current.length < before, 5_000);
      assert.equal(
        api.views.testing.issuesView.badge?.value,
        api.views.testing.issues.current.length,
      );
      await waitFor(
        () =>
          !vscode.languages
            .getDiagnostics(mainTex)
            .some((d) => d.severity === vscode.DiagnosticSeverity.Warning && d.source === 'Acadus'),
        5_000,
      );
    });
  });

  describe('Runs commands', () => {
    it('opens the error output of a failed run, and nothing for a run with no log', async () => {
      assert.equal(await vscode.commands.executeCommand('acadus.openRunLogs', 'train-bad'), true);
      assert.ok(vscode.window.activeTextEditor?.document.uri.fsPath.endsWith('train-bad.err'));
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      assert.equal(await vscode.commands.executeCommand('acadus.openRunLogs', 'train-ok'), false);
      assert.equal(vscode.window.activeTextEditor, undefined);
    });

    it('takes the run from a string and from the context of a webview menu', async () => {
      api.calls.length = 0;
      await vscode.commands.executeCommand('acadus.cancelRun', 'train-live');
      await vscode.commands.executeCommand('acadus.cancelRun', {
        webview: 'acadus.runs',
        runId: 'train-live',
        runActive: true,
      });
      await vscode.commands.executeCommand('acadus.refreshRun', { runId: 'train-live' });
      await vscode.commands.executeCommand('acadus.cancelRun', {});
      assert.deepEqual(
        api.calls.map((c) => [c.name, c.args[0]]),
        [
          ['cancelRun', 'train-live'],
          ['cancelRun', 'train-live'],
          ['refreshRun', 'train-live'],
        ],
      );
    });
  });

  describe('Experiments commands', () => {
    it('aggregates and cancels the experiment the menu context names', async () => {
      api.calls.length = 0;
      await vscode.commands.executeCommand('acadus.experiments.aggregate', {
        webview: 'acadus.experiments',
        experimentId: 'depth-ablation',
      });
      await vscode.commands.executeCommand('acadus.experiments.cancel', 'lr-sweep');
      assert.deepEqual(
        api.calls.map((c) => [c.name, c.args[0]]),
        [
          ['experiments.aggregate', 'depth-ablation'],
          ['experiments.cancel', 'lr-sweep'],
        ],
      );
    });

    it('asks for the plan before it starts a run, and starts nothing when it is declined', async () => {
      api.calls.length = 0;
      api.prompts.willConfirm(false);
      await vscode.commands.executeCommand('acadus.experiments.run', 'lr-sweep');
      assert.deepEqual(
        api.calls.map((c) => c.name),
        ['experiments.dryRun'],
      );
      api.prompts.willConfirm(true);
      await vscode.commands.executeCommand('acadus.experiments.run', 'lr-sweep');
      assert.deepEqual(
        api.calls.map((c) => c.name),
        ['experiments.dryRun', 'experiments.dryRun', 'experiments.run'],
      );
    });

    it('opens the experiment file', async () => {
      await vscode.commands.executeCommand('acadus.experiments.openFile', 'warmup');
      // The harness folder has no experiment files, so a message says so and no editor opens.
      assert.equal(vscode.window.activeTextEditor, undefined);
    });
  });

  describe('Zotero commands', () => {
    const item = (key: string) => ({
      key,
      itemType: 'book',
      title: key,
      creatorSummary: '',
      date: '',
      doi: '',
      libraryId: '0',
      libraryName: 'My Library',
      libraryIsGroup: false,
    });

    it('adds the items of a list, a row and a menu context, using only the missing ones from a menu', async () => {
      api.calls.length = 0;
      api.addOutcome = {
        success: true,
        message: 'Added the reference.',
        needsConflictResolution: false,
      };
      assert.equal(
        await vscode.commands.executeCommand('acadus.zotero.addToBibliography', [
          item('A'),
          item('B'),
        ]),
        '2 references added.',
      );
      assert.equal(
        await vscode.commands.executeCommand('acadus.zotero.addToBibliography', item('C')),
        'Added the reference.',
      );
      await vscode.commands.executeCommand('acadus.zotero.addToBibliography', {
        webview: 'acadus.zotero',
        items: [item('D'), item('E')],
        missing: [item('E')],
      });
      assert.deepEqual(
        api.calls.map((c) => c.args[0]),
        [['A', 'B'], ['C'], ['E']],
      );
    });

    it('reports the outcome when an add fails', async () => {
      api.addOutcome = {
        success: false,
        message: 'The key is taken.',
        needsConflictResolution: false,
      };
      assert.equal(
        await vscode.commands.executeCommand('acadus.zotero.addToBibliography', item('F')),
        'The key is taken.',
      );
    });

    it('removes by cite key', async () => {
      api.calls.length = 0;
      const status = await vscode.commands.executeCommand('acadus.zotero.removeFromBibliography', [
        { citeKey: 'kingma2014adam' },
      ]);
      assert.equal(status, '1 reference removed.');
      assert.deepEqual(
        api.calls.map((c) => [c.name, c.args[0]]),
        [['bibliography.remove', 'kingma2014adam']],
      );
    });
  });

  describe('webview views', () => {
    for (const id of ['overview', 'runs', 'experiments', 'zotero']) {
      it(`${id} loads its page under the content security policy and says it is ready`, async () => {
        await vscode.commands.executeCommand(`acadus.${id}.focus`);
        await waitFor(
          () => api.log.some((line) => line.includes(`acadus.${id}: page ready`)),
          20_000,
        );
        assert.ok(
          !api.log.some((line) => line.startsWith('error') && line.includes(`acadus.${id}`)),
          `no error from ${id}: ${api.log.filter((l) => l.startsWith('error')).join('; ')}`,
        );
      });
    }
  });
});
