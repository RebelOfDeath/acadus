import { readFile } from 'node:fs/promises';
import path from 'node:path';
import * as prettier from 'prettier';
import { describe, expect, it } from 'vitest';
import { MANIFEST_PATH, restrictedConfigurationKeys, SETTING_KEYS } from '@acadus/core';
import { COMMAND_IDS, COMMANDS, helpCommandOf } from '../../src/contributes/commands';
import { applyGenerated, generateContributes } from '../../src/contributes/generate';
import { readFragments } from '../../src/contributes/readFragments';
import { KEYBINDINGS } from '../../src/contributes/keybindings';
import { MENUS, SUBMENUS, VIEW_IDS } from '../../src/contributes/menus';
import type { SetupCatalogue } from '@acadus/core';
import features from '../../../core/resources/setup/features.json' with { type: 'json' };
import { VIEW_CONTAINER_ID, VIEWS } from '../../src/contributes/views';
import { WALKTHROUGH_ID, WALKTHROUGH_STEPS } from '../../src/contributes/walkthrough';

interface MenuEntry {
  command?: string;
  submenu?: string;
  when?: string;
  group?: string;
}

interface ExtensionManifest {
  name: string;
  publisher: string;
  displayName: string;
  main: string;
  extensionKind?: string[];
  activationEvents?: string[];
  engines: { vscode: string };
  capabilities: {
    untrustedWorkspaces: { supported: string; restrictedConfigurations: string[] };
  };
  contributes: {
    commands: { command: string; title: string; category?: string; icon?: string }[];
    submenus: { id: string; label: string }[];
    menus: Record<string, MenuEntry[]>;
    keybindings: { command: string; key: string; mac: string; when: string }[];
    viewsContainers: { activitybar: { id: string; title: string; icon: string }[] };
    views: Record<
      string,
      { id: string; name: string; type?: string; when?: string; visibility?: string }[]
    >;
    walkthroughs: { id: string; steps: { id: string; media: { markdown: string } }[] }[];
    configuration: { title: string; order: number; properties: Record<string, unknown> }[];
  };
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
}

const extensionDir = path.resolve(import.meta.dirname, '..', '..');
const repoRoot = path.resolve(extensionDir, '..', '..');
const packagePath = path.join(extensionDir, 'package.json');
const packageText = await readFile(packagePath, 'utf8');
const manifest = JSON.parse(packageText) as ExtensionManifest;
/** The contributions of this workstream; the fragments of the others merge on top of them in package.json. */
const base = generateContributes() as unknown as ExtensionManifest['contributes'];
const fragments = await readFragments(extensionDir);

/**
 * `vscode.lm.registerMcpServerDefinitionProvider` and `McpHttpServerDefinition` first appear in the
 * VS Code 1.101 API (checked in @types/vscode 1.101.0; 1.100.0 has neither). Inlay hints are older.
 */
const MINIMUM_VSCODE = '1.101.0';

/** The context keys that `when` clauses may use. The shell and the feature workstreams set them. */
const CONTEXT_KEYS = new Set([
  'acadus.hasManifest',
  'acadus.hasAcadusDir',
  'acadus.overleafConnected',
  'acadus.kbPresent',
  'acadus.kbIsServer',
  'acadus.kbHasHosted',
  'acadus.kbHasUpstreams',
  'acadus.kbSignedIn',
  'acadus.runnerIsExp',
  'acadus.manuscriptRootPaths',
  'acadus.caretOnIncludegraphics',
  'acadus.caretOnBinding',
  'acadus.bibConflicts',
  'acadus.beamerDeck',
  'acadus.slidesTyping',
]);

describe('generated parts of package.json', () => {
  it('are up to date: run `npm run generate -w packages/extension` when this fails', async () => {
    const options = (await prettier.resolveConfig(packagePath)) ?? {};
    const expected = await prettier.format(
      JSON.stringify(
        applyGenerated(JSON.parse(packageText) as Record<string, unknown>, fragments),
        null,
        2,
      ),
      { ...options, filepath: packagePath },
    );
    expect(packageText).toBe(expected);
  });

  it('merge every fragment of contributions/ without a repeated command, view or setting id', () => {
    const merged = manifest as unknown as { contributes: { commands: { command: string }[] } };
    const ids = merged.contributes.commands.map((c) => c.command);
    expect(new Set(ids).size).toBe(ids.length);
    for (const command of base.commands) expect(ids).toContain(command.command);
    for (const fragment of fragments) {
      const own = (fragment.contributes['commands'] ?? []) as { command: string }[];
      for (const command of own) expect(ids).toContain(command.command);
    }
  });

  it('list the restricted settings of the registry as restrictedConfigurations', () => {
    expect(manifest.capabilities.untrustedWorkspaces.supported).toBe('limited');
    expect(manifest.capabilities.untrustedWorkspaces.restrictedConfigurations).toEqual(
      restrictedConfigurationKeys(),
    );
  });

  it('contribute every setting of the registry, in the settings sections in order', () => {
    const keys = base.configuration.flatMap((s) => Object.keys(s.properties));
    expect([...keys].sort()).toEqual([...SETTING_KEYS].sort());
    const orders = base.configuration.map((section) => section.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    expect(base.configuration.map((section) => section.title)).toEqual([
      'Manuscript',
      'Runner',
      'Execution',
      'LaTeX',
      'AI Rewrite',
      'Text Rules',
      'Agents',
      'Implementation',
      'Languages',
      'Overleaf Sync',
      'Zotero Library',
      'Literature Knowledge Base',
      'Agent Tools',
    ]);
  });

  it('give every restricted setting a scope the editor can restrict', () => {
    const properties = Object.fromEntries(
      base.configuration.flatMap((s) => Object.entries(s.properties)),
    ) as Record<string, { scope: string }>;
    for (const key of manifest.capabilities.untrustedWorkspaces.restrictedConfigurations) {
      expect(['machine', 'machine-overridable']).toContain(properties[key]?.scope);
    }
  });
});

describe('extension package.json', () => {
  it('has the identity the marketplace listing needs', () => {
    expect(manifest.publisher).toBe('acadus');
    expect(manifest.name).toBe('acadus');
    expect(manifest.displayName).toBe('Acadus');
    expect(manifest.main).toBe('./dist/extension.js');
  });

  it('runs where the files are (workspace extension host), also in remote windows', () => {
    expect(manifest.extensionKind).toEqual(['workspace']);
  });

  describe('activation events', () => {
    it('are limited to the manifest check; commands activate through their contribution', () => {
      expect(manifest.activationEvents).toEqual([`workspaceContains:${MANIFEST_PATH}`]);
    });

    it('never use a startup or catch-all event', () => {
      const forbidden = ['*', 'onStartupFinished', 'onLanguage', 'onFileSystem', 'onView', 'onUri'];
      for (const event of manifest.activationEvents ?? []) {
        expect(
          forbidden.some((prefix) => event === prefix || event.startsWith(`${prefix}:`)),
          event,
        ).toBe(false);
      }
    });

    it('rely on the implicit onCommand events, which need an engine of 1.74 or newer', () => {
      expect(MINIMUM_VSCODE.split('.').map(Number)[1]).toBeGreaterThanOrEqual(74);
    });
  });

  describe('commands', () => {
    it('are all under the acadus. prefix and have the Acadus category', () => {
      expect(base.commands.length).toBe(COMMANDS.length);
      for (const command of base.commands) {
        expect(command.command).toMatch(/^acadus\.[A-Za-z]+(\.[A-Za-z]+)?$/);
        expect(command.category).toBe('Acadus');
      }
    });

    it('have no duplicate ids and no empty titles', () => {
      expect(COMMAND_IDS.size).toBe(COMMANDS.length);
      for (const command of COMMANDS) expect(command.title.trim()).not.toBe('');
    });

    it('include the 35 commands of ACT-01 to ACT-35 and every command id of the checklist', async () => {
      const text = await readFile(path.join(repoRoot, 'tools', 'parity', 'actions.md'), 'utf8');
      const submenus = new Set(SUBMENUS.map((s) => s.id));
      const rows = text
        .split('\n')
        .filter((line) => /^\| ACT-\d+ \|/.test(line))
        .map((line) => line.split('|').map((cell) => cell.trim()));
      const wanted = new Set<string>();
      let numbered = 0;
      for (const cells of rows) {
        const id = cells[1] ?? '';
        const command = cells[4] ?? '';
        if (!/^acadus\.[A-Za-z.]+$/.test(command) || submenus.has(command)) continue;
        wanted.add(command);
        if (Number(id.slice(4)) <= 35) numbered += 1;
      }
      expect(numbered).toBe(35);
      expect([...wanted].filter((command) => !COMMAND_IDS.has(command))).toEqual([]);
    });

    it('include the commands that notifications, decisions and the walkthrough call', () => {
      for (const id of [
        'acadus.compile',
        'acadus.importPyCharmSettings',
        'acadus.showLog',
        'acadus.installAcadusExp',
        'acadus.useBuiltInRunner',
        'acadus.detectAcadusExp',
        'acadus.openRunLogs',
        'acadus.explainFreshness',
        'acadus.mcp.rotateToken',
        'acadus.mcp.connectAgents',
        'acadus.agents.checkEngine',
        'acadus.rewrite.testConnection',
        'acadus.latex.validateToolchain',
        'acadus.zotero.testConnection',
      ]) {
        expect(COMMAND_IDS.has(id), id).toBe(true);
      }
    });

    it('hide commands that need an argument from the palette', () => {
      const ids = (MENUS['commandPalette'] ?? [])
        .filter((item) => item.when === 'false')
        .map((item) => item.command);
      expect(ids).toContain('acadus.cancelRun');
      expect(ids).toContain('acadus.knowledgeBase.add');
      expect(ids).not.toContain('acadus.initializeProject');
    });

    it('offer the acadus-exp commands only when the runner is acadus-exp', () => {
      const when = (id: string) =>
        (MENUS['commandPalette'] ?? []).find((i) => i.command === id)?.when ?? '';
      for (const id of ['acadus.experiments.run', 'acadus.experiments.aggregate']) {
        expect(when(id), id).toContain('acadus.runnerIsExp');
      }
      expect(when('acadus.experiments.openFile')).not.toContain('acadus.runnerIsExp');
    });

    it('always offer Initialize Research Project when a folder is open (SUP-18)', () => {
      const entry = (MENUS['commandPalette'] ?? []).find(
        (i) => i.command === 'acadus.initializeProject',
      );
      expect(entry?.when).toBe('workspaceFolderCount > 0');
    });
  });

  describe('menus', () => {
    it('only name declared commands and declared submenus', () => {
      const submenuIds = new Set(SUBMENUS.map((s) => s.id));
      for (const [menu, items] of Object.entries(base.menus)) {
        for (const item of items) {
          if (item.command) {
            expect(COMMAND_IDS.has(item.command), `${menu}: ${item.command}`).toBe(true);
          }
          if (item.submenu) {
            expect(submenuIds.has(item.submenu), `${menu}: ${item.submenu}`).toBe(true);
          }
        }
      }
      expect(base.submenus.map((s) => s.id)).toEqual(SUBMENUS.map((s) => s.id));
    });

    it('use only known context keys in when clauses', () => {
      const clauses = [
        ...Object.values(base.menus)
          .flat()
          .map((i) => i.when),
        ...base.keybindings.map((k) => k.when),
        ...Object.values(base.views)
          .flat()
          .map((v) => v.when),
      ].filter((clause): clause is string => typeof clause === 'string');
      const unknown = new Set<string>();
      for (const clause of clauses) {
        // A webview panel id or a comment controller id is not a context key.
        const withoutPanels = clause.replace(
          /(activeWebviewPanelId|commentController) == \S+/g,
          '',
        );
        for (const [key] of withoutPanels.matchAll(/\bacadus\.[A-Za-z]+\b/g)) {
          if (!CONTEXT_KEYS.has(key) && !(VIEW_IDS as readonly string[]).includes(key)) {
            unknown.add(key);
          }
        }
      }
      expect([...unknown]).toEqual([]);
    });

    it('put the Acadus submenu in the overview title, in the sections of the Kotlin menu', () => {
      const title = base.menus['view/title'] ?? [];
      expect(
        title.some((i) => i.submenu === 'acadus.menu' && i.when === 'view == acadus.overview'),
      ).toBe(true);
      const groups = new Set((base.menus['acadus.menu'] ?? []).map((i) => i.group?.split('@')[0]));
      expect([...groups]).toEqual([
        '1_project',
        '2_results',
        '3_manuscript',
        '4_literature',
        '5_ideas',
        '6_overleaf',
        '7_agents',
        '8_settings',
      ]);
    });

    it('offer a help button in the title of every view', () => {
      const title = base.menus['view/title'] ?? [];
      for (const view of VIEW_IDS) {
        expect(
          title.some((i) => i.command === helpCommandOf(view) && i.when === `view == ${view}`),
          view,
        ).toBe(true);
      }
    });

    it('limit the explorer entries as the checklist says', () => {
      const explorer = base.menus['explorer/context'] ?? [];
      const find = (id: string) => explorer.find((i) => i.command === id || i.submenu === id);
      expect(find('acadus.registerProducer')?.when).toContain('py|r|jl|m|do');
      expect(find('acadus.knowledgeBase.add')?.when).toContain('pdf|bib');
      expect(find('acadus.manuscriptFolderMenu')?.when).toBe(
        'explorerResourceIsFolder && resourcePath in acadus.manuscriptRootPaths',
      );
    });
  });

  describe('keybindings (decision L5)', () => {
    it('keep the four PyCharm keys for the formatting toggles', () => {
      expect(base.keybindings.length).toBe(KEYBINDINGS.length);
      expect(Object.fromEntries(base.keybindings.map((k) => [k.command, [k.key, k.mac]]))).toEqual({
        'acadus.toggleBold': ['ctrl+shift+b', 'cmd+shift+b'],
        'acadus.toggleItalic': ['ctrl+i', 'cmd+i'],
        'acadus.toggleUnderline': ['ctrl+u', 'cmd+u'],
        'acadus.toggleLink': ['ctrl+alt+shift+r', 'cmd+alt+shift+r'],
      });
    });

    it('apply only in writable LaTeX editors, so no default key changes elsewhere', () => {
      for (const binding of base.keybindings) {
        expect(binding.when).toBe('editorLangId == latex && editorTextFocus && !editorReadonly');
      }
    });
  });

  describe('views (decision L6)', () => {
    it('contribute the Acadus container with the six views in order', () => {
      expect(base.viewsContainers.activitybar).toEqual([
        { id: VIEW_CONTAINER_ID, title: 'Acadus', icon: 'media/acadus.svg' },
      ]);
      expect((base.views[VIEW_CONTAINER_ID] ?? []).map((v) => v.id)).toEqual([
        'acadus.overview',
        'acadus.provenance',
        'acadus.issues',
        'acadus.runs',
        'acadus.experiments',
        'acadus.zotero',
      ]);
      expect(VIEWS.map((v) => v.id)).toEqual([...VIEW_IDS]);
    });

    it('open Overview, Provenance and Issues in a new workspace and fold the others', () => {
      const views = base.views[VIEW_CONTAINER_ID] ?? [];
      expect(views.filter((v) => v.visibility === 'collapsed').map((v) => v.id)).toEqual([
        'acadus.runs',
        'acadus.experiments',
        'acadus.zotero',
      ]);
    });

    it('show only the Overview without a manifest: it has the first question', () => {
      const views = base.views[VIEW_CONTAINER_ID] ?? [];
      expect(views.filter((v) => v.when === undefined).map((v) => v.id)).toEqual([
        'acadus.overview',
      ]);
    });

    it('declare a monochrome activity bar icon', async () => {
      const svg = await readFile(path.join(extensionDir, 'media', 'acadus.svg'), 'utf8');
      expect(svg).toContain('currentColor');
    });
  });

  describe('walkthrough', () => {
    it('has the setup steps and every step has a media file', async () => {
      const walkthrough = base.walkthroughs.find((w) => w.id === WALKTHROUGH_ID);
      expect(walkthrough?.steps.map((s) => s.id)).toEqual(WALKTHROUGH_STEPS.map((s) => s.id));
      for (const step of walkthrough?.steps ?? []) {
        const text = await readFile(path.join(extensionDir, step.media.markdown), 'utf8');
        expect(text.length).toBeGreaterThan(100);
      }
    });

    it('calls only commands that exist', () => {
      const known = new Set(manifest.contributes.commands.map((command) => command.command));
      const links = WALKTHROUGH_STEPS.flatMap((step) => [
        ...step.description.matchAll(/\(command:(acadus\.[A-Za-z.]+)\?([^)]*)\)/g),
      ]);
      expect(links).toHaveLength(features.features.length);
      for (const [, id, args] of links) {
        expect(known.has(id ?? ''), id).toBe(true);
        const [feature] = JSON.parse(decodeURIComponent(args ?? '')) as string[];
        expect(features.features.map((each) => each.id)).toContain(feature);
      }
    });
  });

  describe('the shared list of features', () => {
    it('names only commands of this extension', () => {
      const known = new Set(manifest.contributes.commands.map((command) => command.command));
      const { features: entries, needs } = features as unknown as SetupCatalogue;
      const actions = [
        ...entries.flatMap((each) => [each.vscode.start, each.vscode.open]),
        ...Object.values(needs).map((need) => need.fix?.vscode),
      ].flatMap((action) => (action ? [action.command] : []));
      for (const id of actions) expect(known.has(id), id).toBe(true);
    });
  });

  describe('minimum VS Code version', () => {
    it(`is ^${MINIMUM_VSCODE}`, () => {
      expect(manifest.engines.vscode).toBe(`^${MINIMUM_VSCODE}`);
    });

    it('matches the @types/vscode version, which vsce requires to be no newer than the engine', () => {
      expect(manifest.devDependencies?.['@types/vscode']).toBe(MINIMUM_VSCODE);
    });
  });

  it('has no runtime dependencies, since the bundle inlines everything', () => {
    expect(manifest.dependencies ?? {}).toEqual({});
  });
});
