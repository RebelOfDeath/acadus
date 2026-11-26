import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { NodeFileSystem } from '@acadus/core';
import {
  createTestWorkspace,
  InMemorySettings,
  InMemoryStateStore,
  ScriptedPrompts,
} from '@acadus/core/testing';
import { useTempProjects } from '@acadus/core/testing/vitest';
import { fixturePath } from '@acadus/test-fixtures';
import { maybeOfferPyCharmImport } from '../../../src/import/offer';
import { SECRETS_NOTICE } from '../../../src/import/plan';
import { runImport } from '../../../src/import/runImport';

const BOM = String.fromCharCode(0xfeff);

const ROOT = '/project';

const PROJECT_XML = `<?xml version="1.0" encoding="UTF-8"?>
<project version="4">
  <component name="AcadusProjectSettings">
    <option name="latexPdfSync" value="AUTO" />
    <option name="onboardingCompiled" value="true" />
    <option name="seededFromAppSettings" value="true" />
  </component>
</project>`;
const RUNNER_XML = `<project version="4"><component name="AcadusRunnerSettings"><option name="runner" value="built-in"/></component></project>`;

function setup(
  files: Record<string, string>,
  platform: Parameters<typeof createTestWorkspace>[0] = {},
) {
  return createTestWorkspace({
    root: ROOT,
    files: Object.fromEntries(Object.entries(files).map(([p, c]) => [`${ROOT}/${p}`, c])),
    ...platform,
  });
}

describe('runImport', () => {
  it('shows what it would set and writes settings and state when confirmed', async () => {
    const { workspace, platform } = setup({
      '.idea/acadus.xml': PROJECT_XML,
      '.idea/acadus-runner.xml': RUNNER_XML,
    });
    const prompts = new ScriptedPrompts().willConfirm(true).willNotify(undefined);
    const outcome = await runImport(workspace, prompts);

    expect(outcome.status).toBe('imported');
    expect(outcome.settingsWritten).toBe(2);
    expect(outcome.stateWritten).toBe(1);
    expect(platform.settings.updates).toEqual([
      { key: 'acadus.latex.pdfSync', value: 'auto', target: 'workspace' },
      { key: 'acadus.runner.kind', value: 'built-in', target: 'workspace' },
    ]);
    expect(platform.settings.inspect('acadus.latex.pdfSync').workspace).toBe('auto');
    expect(platform.state.get('acadus.onboarding.compiled')).toBe(true);
    expect(platform.state.get('acadus.settingsImportOffered')).toBe(true);

    const confirm = prompts.callsOf('confirm')[0]?.args as { message: string; detail: string };
    expect(confirm.message).toBe('Write 2 settings and 1 remembered value for project?');
    expect(confirm.detail).toContain('acadus.latex.pdfSync = "auto"');
    expect(confirm.detail).toContain('acadus.runner.kind = "built-in"');
    expect(confirm.detail).toContain('acadus.onboarding.compiled = true');
    expect(confirm.detail).toContain('1 have no counterpart in VS Code');
    expect(confirm.detail).toContain('Nothing under .idea is changed.');
    expect(confirm.detail).toContain(SECRETS_NOTICE);
  });

  it('tells the result and opens the settings when asked', async () => {
    const { workspace } = setup({ '.idea/acadus.xml': PROJECT_XML });
    const openSettings = vi.fn();
    const prompts = new ScriptedPrompts().willConfirm(true).willNotify('settings');
    const outcome = await runImport(workspace, prompts, { openSettings });
    await outcome.followUp;
    expect(openSettings).toHaveBeenCalledOnce();
    const notice = prompts.callsOf('notify')[0]?.args as { message: string; detail: string };
    expect(notice.message).toBe('Imported 1 setting and 1 remembered value from PyCharm.');
    expect(notice.detail).toContain('Tokens and keys are not imported');
  });

  it('does not open the settings when the notification is dismissed', async () => {
    const { workspace } = setup({ '.idea/acadus.xml': PROJECT_XML });
    const openSettings = vi.fn();
    const prompts = new ScriptedPrompts().willConfirm(true).willNotify(undefined);
    await (
      await runImport(workspace, prompts, { openSettings })
    ).followUp;
    expect(openSettings).not.toHaveBeenCalled();
  });

  it('writes nothing when the user declines', async () => {
    const { workspace, platform } = setup({ '.idea/acadus.xml': PROJECT_XML });
    const prompts = new ScriptedPrompts().willConfirm(false);
    const outcome = await runImport(workspace, prompts);
    expect(outcome.status).toBe('declined');
    expect(platform.settings.updates).toEqual([]);
    expect(platform.state.get('acadus.onboarding.compiled')).toBe(false);
    expect(platform.state.get('acadus.settingsImportOffered')).toBe(false);
    expect(prompts.callsOf('notify')).toEqual([]);
  });

  it('says plainly that there is nothing to import when no file exists', async () => {
    const { workspace, platform } = setup({});
    const prompts = new ScriptedPrompts().willNotify(undefined);
    const outcome = await runImport(workspace, prompts);
    await outcome.followUp;
    expect(outcome.status).toBe('no-files');
    expect(prompts.callsOf('confirm')).toEqual([]);
    const notice = prompts.callsOf('notify')[0]?.args as { message: string; detail: string };
    expect(notice.message).toBe('No PyCharm settings found in project.');
    expect(notice.detail).toContain('.idea/acadus.xml');
    expect(notice.detail).toContain('.idea/acadus-runner.xml');
    expect(platform.settings.updates).toEqual([]);
  });

  it('works in a folder without a manifest, since it never reads one', async () => {
    const { workspace, platform } = setup({ '.idea/acadus-runner.xml': RUNNER_XML });
    expect(await platform.fs.stat(`${ROOT}/.acadus/manifest.yaml`)).toBeUndefined();
    const prompts = new ScriptedPrompts().willConfirm(true).willNotify(undefined);
    expect((await runImport(workspace, prompts)).status).toBe('imported');
    expect(platform.settings.inspect('acadus.runner.kind').workspace).toBe('built-in');
  });

  it('reports a malformed file and writes nothing', async () => {
    const { workspace, platform } = setup({ '.idea/acadus.xml': '<project><component' });
    const prompts = new ScriptedPrompts().willNotify(undefined);
    const outcome = await runImport(workspace, prompts);
    await outcome.followUp;
    expect(outcome.status).toBe('unreadable');
    const notice = prompts.callsOf('notify')[0]?.args as { level: string; detail: string };
    expect(notice.level).toBe('warning');
    expect(notice.detail).toContain('.idea/acadus.xml could not be read');
    expect(platform.settings.updates).toEqual([]);
  });

  it('imports the good file and lists the problem of the bad one in the confirmation', async () => {
    const { workspace } = setup({
      '.idea/acadus.xml': '<project>',
      '.idea/acadus-runner.xml': RUNNER_XML,
    });
    const prompts = new ScriptedPrompts().willConfirm(true).willNotify(undefined);
    expect((await runImport(workspace, prompts)).status).toBe('imported');
    const confirm = prompts.callsOf('confirm')[0]?.args as { detail: string };
    expect(confirm.detail).toContain('.idea/acadus.xml could not be read');
  });

  it('reads a file with a byte order mark and CRLF line endings', async () => {
    const { workspace, platform } = setup({
      '.idea/acadus.xml': `${BOM}${PROJECT_XML}`.replaceAll('\n', '\r\n'),
    });
    const prompts = new ScriptedPrompts().willConfirm(true).willNotify(undefined);
    expect((await runImport(workspace, prompts)).status).toBe('imported');
    expect(platform.settings.inspect('acadus.latex.pdfSync').workspace).toBe('auto');
  });

  it('has nothing to do the second time and writes nothing again', async () => {
    const { workspace, platform } = setup({ '.idea/acadus.xml': PROJECT_XML });
    await (
      await runImport(workspace, new ScriptedPrompts().willConfirm(true).willNotify(undefined))
    ).followUp;
    const writes = platform.settings.updates.length;
    const second = new ScriptedPrompts().willNotify(undefined);
    const outcome = await runImport(workspace, second);
    expect(outcome.status).toBe('nothing-to-import');
    expect(platform.settings.updates).toHaveLength(writes);
    expect(second.callsOf('confirm')).toEqual([]);
  });

  it('does not overwrite a setting the workspace sets differently', async () => {
    const settings = new InMemorySettings({ workspace: { 'acadus.latex.pdfSync': 'off' } });
    const { workspace } = setup({ '.idea/acadus.xml': PROJECT_XML }, { platform: { settings } });
    const prompts = new ScriptedPrompts().willConfirm(true).willNotify(undefined);
    await runImport(workspace, prompts);
    expect(settings.inspect('acadus.latex.pdfSync').workspace).toBe('off');
    const confirm = prompts.callsOf('confirm')[0]?.args as { detail: string };
    expect(confirm.detail).toContain('1 differ from values this workspace already sets');
  });

  it('keeps going and reports the writes that fail', async () => {
    const settings = new InMemorySettings();
    const original = settings.update.bind(settings);
    vi.spyOn(settings, 'update').mockImplementation((key, value, target) =>
      key === 'acadus.runner.kind'
        ? Promise.reject(new Error('read-only file'))
        : original(key, value, target),
    );
    const { workspace, platform } = setup(
      { '.idea/acadus.xml': PROJECT_XML, '.idea/acadus-runner.xml': RUNNER_XML },
      { platform: { settings, state: new InMemoryStateStore() } },
    );
    const prompts = new ScriptedPrompts().willConfirm(true).willNotify(undefined);
    const outcome = await runImport(workspace, prompts);
    await outcome.followUp;
    expect(outcome.settingsWritten).toBe(1);
    expect(outcome.failures).toEqual(['acadus.runner.kind: read-only file']);
    expect(platform.state.get('acadus.onboarding.compiled')).toBe(true);
    const notice = prompts.callsOf('notify')[0]?.args as { level: string; detail: string };
    expect(notice.level).toBe('warning');
    expect(notice.detail).toContain('read-only file');
  });

  it('never writes a secret, even when the plan runs over the project fixture', async () => {
    const { workspace, platform } = setup({
      '.idea/acadus.xml': `<project><component name="AcadusProjectSettings"><option name="overleafToken" value="olp_x"/><option name="latexPdfSync" value="AUTO"/></component></project>`,
    });
    await (
      await runImport(workspace, new ScriptedPrompts().willConfirm(true).willNotify(undefined))
    ).followUp;
    expect(platform.secrets.writes).toEqual([]);
    expect(JSON.stringify(platform.settings.updates)).not.toContain('olp_x');
  });
});

describe('runImport on the real file system', () => {
  const projects = useTempProjects();

  async function snapshot(dir: string): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const name of (await readdir(dir)).sort()) {
      out[name] = (await readFile(path.join(dir, name))).toString('base64');
    }
    return out;
  }

  it('reads the fixture project, whose path has a space and unicode, and leaves .idea byte for byte', async () => {
    const project = await projects.create(fixturePath('pycharm-project'), { hostileName: true });
    const idea = project.resolve('.idea');
    const before = await snapshot(idea);
    const { workspace, platform } = createTestWorkspace({
      root: project.dir,
      platform: { fs: new NodeFileSystem() },
    });
    const prompts = new ScriptedPrompts().willConfirm(true).willNotify(undefined);
    const outcome = await runImport(workspace, prompts);
    await outcome.followUp;

    expect(outcome.status).toBe('imported');
    const settings = Object.fromEntries(platform.settings.updates.map((u) => [u.key, u.value]));
    expect(settings).toEqual({
      'acadus.latex.pdfSync': 'auto',
      'acadus.latex.rootDocument': 'main.tex',
      'acadus.overleaf.autoPullMinutes': 15,
      'acadus.overleaf.remoteUrl': 'https://git@git.overleaf.com/6543210abcdef',
      'acadus.zotero.bibPath': 'refs & notes.bib',
      'acadus.runner.kind': 'built-in',
    });
    expect(platform.state.get('acadus.kb.agentsConnected')).toEqual({
      path: project.dir,
      version: '1.1.0',
    });
    expect(platform.state.get('acadus.paperTemplate')).toBe('acm');
    expect(platform.state.get('acadus.overleaf.lastSyncedCommit')).toBe(
      '0123456789abcdef0123456789abcdef01234567',
    );
    expect(platform.state.get('acadus.dismissed.init')).toBe(true);
    expect(await snapshot(idea)).toEqual(before);
    expect((await readdir(project.dir)).sort()).toEqual(
      ['.acadus', '.idea', 'README.md', 'main.tex', 'results', 'scripts'].sort(),
    );
  });
});

describe('maybeOfferPyCharmImport', () => {
  const host = { commands: { run: vi.fn(() => Promise.resolve(undefined)) } };

  it('offers once when the folder has a PyCharm file and no Acadus settings', async () => {
    const { workspace } = setup({ '.idea/acadus.xml': PROJECT_XML });
    const prompts = new ScriptedPrompts().willNotify('later');
    (workspace.platform as { prompts: unknown }).prompts = prompts;
    await maybeOfferPyCharmImport(host, workspace);
    const offer = prompts.callsOf('notify')[0]?.args as {
      message: string;
      detail: string;
      actions: { id: string; label: string }[];
    };
    expect(offer.message).toContain('has Acadus settings from PyCharm');
    expect(offer.detail).toContain('Tokens and keys are not imported');
    expect(offer.actions.map((a) => a.label)).toEqual([
      'Review and Import',
      'Not now',
      "Don't Ask Again",
    ]);
  });

  async function offerWith(
    answer: string | undefined,
    files: Record<string, string>,
    prep?: (p: ReturnType<typeof setup>) => void,
  ) {
    const env = setup(files);
    prep?.(env);
    const prompts = new ScriptedPrompts().willNotify(answer);
    (env.workspace.platform as { prompts: unknown }).prompts = prompts;
    return { ...env, prompts, done: maybeOfferPyCharmImport(host, env.workspace) };
  }

  it('stores nothing for "Not now" and for a dismissed notification', async () => {
    for (const answer of ['later', undefined]) {
      const { platform, done } = await offerWith(answer, { '.idea/acadus.xml': PROJECT_XML });
      await done;
      expect(platform.state.get('acadus.settingsImportOffered')).toBe(false);
    }
  });

  it('stores the flag for "Don\'t Ask Again"', async () => {
    const { platform, done } = await offerWith('never', { '.idea/acadus.xml': PROJECT_XML });
    await done;
    expect(platform.state.get('acadus.settingsImportOffered')).toBe(true);
  });

  it('runs the import for "Review and Import"', async () => {
    const env = setup({ '.idea/acadus-runner.xml': RUNNER_XML });
    const prompts = new ScriptedPrompts()
      .willNotify('import')
      .willConfirm(true)
      .willNotify('settings');
    (env.workspace.platform as { prompts: unknown }).prompts = prompts;
    const run = vi.fn(() => Promise.resolve(undefined));
    await maybeOfferPyCharmImport({ commands: { run } }, env.workspace);
    expect(env.platform.settings.inspect('acadus.runner.kind').workspace).toBe('built-in');
    expect(env.platform.state.get('acadus.settingsImportOffered')).toBe(true);
    expect(run).toHaveBeenCalledWith('acadus.openSettings', []);
  });

  it('does not offer without a PyCharm file, a folder named like one, or after an earlier answer', async () => {
    for (const files of [{}, { '.idea/acadus.xml/inner.txt': 'x' }] as Record<string, string>[]) {
      const { prompts, done } = await offerWith(undefined, files);
      await done;
      expect(prompts.callsOf('notify')).toEqual([]);
    }
    const { prompts, done } = await offerWith(
      undefined,
      { '.idea/acadus.xml': PROJECT_XML },
      (env) => void env.platform.state.update('acadus.settingsImportOffered', true),
    );
    await done;
    expect(prompts.callsOf('notify')).toEqual([]);
  });

  it('does not offer when the workspace already sets a project setting', async () => {
    const settings = new InMemorySettings({ workspace: { 'acadus.manuscript.root': 'chapters/' } });
    const env = setup({ '.idea/acadus.xml': PROJECT_XML }, { platform: { settings } });
    const prompts = new ScriptedPrompts();
    (env.workspace.platform as { prompts: unknown }).prompts = prompts;
    await maybeOfferPyCharmImport(host, env.workspace);
    expect(prompts.callsOf('notify')).toEqual([]);
  });

  it('offers when only user settings exist, since they are not project settings', async () => {
    const settings = new InMemorySettings({ user: { 'acadus.manuscript.root': 'chapters/' } });
    const env = setup({ '.idea/acadus.xml': PROJECT_XML }, { platform: { settings } });
    const prompts = new ScriptedPrompts().willNotify('later');
    (env.workspace.platform as { prompts: unknown }).prompts = prompts;
    await maybeOfferPyCharmImport(host, env.workspace);
    expect(prompts.callsOf('notify')).toHaveLength(1);
  });
});
