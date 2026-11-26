import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTINGS, STATE, type SettingKey } from '@acadus/core';
import { InMemorySettings, InMemoryStateStore } from '@acadus/core/testing';
import { fixturesRoot } from '@acadus/test-fixtures';
import {
  buildImportPlan,
  coveredFields,
  describePlan,
  IDEA_FILES,
  type IdeaFiles,
  type PlanContext,
} from '../../../src/import/plan';

const BOM = String.fromCharCode(0xfeff);

const ROOT = '/work/my project';

function project(options: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<project version="4">\n<component name="AcadusProjectSettings">\n${options}\n</component>\n</project>`;
}

function runner(options: string): string {
  return `<project version="4"><component name="AcadusRunnerSettings">${options}</component></project>`;
}

function context(overrides: Partial<PlanContext> & { existing?: Set<string> } = {}) {
  const settings = overrides.settings ?? new InMemorySettings();
  const state = overrides.state ?? new InMemoryStateStore();
  const ctx: PlanContext = {
    root: ROOT,
    homeDir: '/home/tester',
    settings,
    state,
    pathExists: (p) => Promise.resolve(overrides.existing?.has(p) ?? false),
    ...overrides,
  };
  return ctx;
}

async function plan(files: IdeaFiles, ctx: PlanContext = context()) {
  return await buildImportPlan(files, ctx);
}

const settingsOf = (p: Awaited<ReturnType<typeof plan>>) =>
  Object.fromEntries(p.settings.map((s) => [s.key, s.value]));
const stateOf = (p: Awaited<ReturnType<typeof plan>>) =>
  Object.fromEntries(p.state.map((s) => [s.key, s.value]));
const reasons = (p: Awaited<ReturnType<typeof plan>>) =>
  Object.fromEntries(p.skipped.map((s) => [s.source.option, s.reason]));

describe('the real iris-classification acadus.xml', () => {
  it('plans the pdf sync mode and the onboarding state, and skips what has no counterpart', async () => {
    const xml = await readFile(
      path.join(fixturesRoot, 'pycharm-ide', 'iris-classification', '.idea', 'acadus.xml'),
      'utf8',
    );
    const result = await plan({ project: xml });
    expect(settingsOf(result)).toEqual({ 'acadus.latex.pdfSync': 'auto' });
    expect(stateOf(result)).toEqual({
      'acadus.onboarding.compiled': true,
      'acadus.onboarding.dismissed': true,
      'acadus.onboarding.propagated': true,
      'acadus.kb.agentsConnected': { path: ROOT, version: '1.1.0' },
    });
    expect(reasons(result)).toEqual({
      manuscriptRoot: 'unchanged',
      seededFromAppSettings: 'no-counterpart',
    });
    expect(result.problems).toEqual([]);
    expect(result.filesFound).toEqual(['project']);
  });
});

describe('the runner file', () => {
  it('plans the runner kind and flags an executable that does not exist here', async () => {
    const fromFile = await readFile(
      path.join(fixturesRoot, 'pycharm-ide', 'synthetic', '.idea', 'acadus-runner.xml'),
      'utf8',
    );
    const result = await plan({ runner: fromFile });
    expect(settingsOf(result)).toEqual({
      'acadus.runner.kind': 'built-in',
      'acadus.runner.acadusExpExecutable': '/opt/tools/acadus-exp',
    });
    const executable = result.settings.find((s) => s.key === 'acadus.runner.acadusExpExecutable');
    expect(executable?.note).toMatch(/does not exist on this machine/);
    expect(result.settings.find((s) => s.key === 'acadus.runner.kind')?.note).toBeUndefined();
  });

  it('does not flag a path that exists, nor a bare program name', async () => {
    const result = await plan(
      { runner: runner('<option name="acadusExpExecutable" value="/opt/acadus-exp"/>') },
      context({ existing: new Set(['/opt/acadus-exp']) }),
    );
    expect(result.settings[0]?.note).toBeUndefined();
    const bare = await plan({
      runner: runner('<option name="acadusExpExecutable" value="acadus-exp"/>'),
    });
    expect(bare.settings[0]?.note).toBeUndefined();
  });

  it('reads the runner file in the same plan as the project file', async () => {
    const result = await plan({
      project: project('<option name="latexPdfSync" value="OFF"/>'),
      runner: runner('<option name="runner" value="built-in"/>'),
    });
    expect(settingsOf(result)).toEqual({
      'acadus.latex.pdfSync': 'off',
      'acadus.runner.kind': 'built-in',
    });
    expect(result.filesFound).toEqual(['project', 'runner']);
  });

  it('skips a runner option that is blank, as the plugin treats it as inherit', async () => {
    const result = await plan({ runner: runner('<option name="runner" value=""/>') });
    expect(result.settings).toEqual([]);
  });
});

describe('missing, empty and malformed files', () => {
  it('plans nothing and reports no problem when no file exists', async () => {
    const result = await plan({ project: null, runner: undefined });
    expect(result).toEqual({ settings: [], state: [], skipped: [], problems: [], filesFound: [] });
  });

  it('plans nothing for an empty component', async () => {
    const result = await plan({ project: project('') });
    expect(result.settings).toEqual([]);
    expect(result.filesFound).toEqual(['project']);
  });

  it('plans nothing when the component of the class is absent', async () => {
    const result = await plan({
      project:
        '<project version="4"><component name="Else"><option name="a" value="b"/></component></project>',
    });
    expect(result.settings).toEqual([]);
    expect(result.skipped).toEqual([]);
  });

  it('reports a malformed file as a problem and still reads the other file', async () => {
    const result = await plan({
      project: '<project><component name="AcadusProjectSettings">',
      runner: runner('<option name="runner" value="built-in"/>'),
    });
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain(IDEA_FILES.project.path);
    expect(settingsOf(result)).toEqual({ 'acadus.runner.kind': 'built-in' });
  });

  it('reads a file with a byte order mark and CRLF line endings', async () => {
    const xml = `${BOM}${project('<option name="latexPdfSync" value="AUTO"/>')}`.replaceAll(
      '\n',
      '\r\n',
    );
    expect(settingsOf(await plan({ project: xml }))).toEqual({ 'acadus.latex.pdfSync': 'auto' });
  });
});

describe('values', () => {
  it('ignores unknown options and says so', async () => {
    const result = await plan({ project: project('<option name="somethingNew" value="x"/>') });
    expect(result.settings).toEqual([]);
    expect(reasons(result)).toEqual({ somethingNew: 'unknown' });
  });

  it('keeps entities, unicode and spaces of a value', async () => {
    const result = await plan({
      project: project('<option name="zoteroBibPath" value="refs &amp; notes 文献 🧪.bib"/>'),
    });
    expect(settingsOf(result)['acadus.zotero.bibPath']).toBe('refs & notes 文献 🧪.bib');
  });

  it('trims the ends of a text value', async () => {
    const result = await plan({
      project: project('<option name="manuscriptRoot" value="  chapters/  "/>'),
    });
    expect(settingsOf(result)['acadus.manuscript.root']).toBe('chapters/');
  });

  it('expands $PROJECT_DIR$ and $USER_HOME$ in paths, also with spaces in the root', async () => {
    const result = await plan({
      project: project(
        '<option name="implementationWorktreeRoot" value="$PROJECT_DIR$/../wt"/><option name="knowledgeBaseExternalPath" value="$USER_HOME$/kb"/>',
      ),
    });
    expect(settingsOf(result)).toEqual({
      'acadus.implementation.worktreeRoot': `${ROOT}/../wt`,
      'acadus.knowledgeBase.externalPath': '/home/tester/kb',
    });
    expect(result.settings.every((s) => s.note?.includes('does not exist'))).toBe(true);
  });

  it('accepts an enum value in any case', async () => {
    for (const [raw, expected] of [
      ['AUTO', 'auto'],
      ['Auto', 'auto'],
      ['off', 'off'],
    ] as const) {
      const result = await plan({
        project: project(`<option name="latexPdfSync" value="${raw}"/>`),
      });
      expect(settingsOf(result)['acadus.latex.pdfSync']).toBe(expected);
    }
    const server = await plan({
      project: project('<option name="knowledgeBaseConnection" value="SERVER"/>'),
    });
    expect(settingsOf(server)['acadus.knowledgeBase.connection']).toBe('server');
  });

  it('skips an enum value that equals the default whatever its case', async () => {
    const result = await plan({ project: project('<option name="latexPdfSync" value="NOTIFY"/>') });
    expect(result.settings).toEqual([]);
    expect(reasons(result)['latexPdfSync']).toBe('unchanged');
  });

  it('skips an enum value that does not exist', async () => {
    const result = await plan({
      project: project('<option name="latexPdfSync" value="sometimes"/>'),
    });
    expect(result.settings).toEqual([]);
    expect(result.skipped[0]).toMatchObject({ reason: 'invalid' });
    expect(result.skipped[0]?.detail).toContain('"sometimes"');
  });

  it.each([
    ['2000', 'above the maximum of 1440'],
    ['-5', 'below the minimum'],
    ['1.5', 'not an integer'],
    ['soon', 'not a number'],
  ])('skips the pull interval %s as invalid (%s)', async (value, _why) => {
    const result = await plan({
      project: project(`<option name="overleafAutoPullMinutes" value="${value}"/>`),
    });
    expect(result.settings).toEqual([]);
    expect(result.skipped[0]?.reason).toBe('invalid');
  });

  it('imports an integer in range and treats 0 as the default', async () => {
    const ok = await plan({
      project: project('<option name="overleafAutoPullMinutes" value="15"/>'),
    });
    expect(settingsOf(ok)['acadus.overleaf.autoPullMinutes']).toBe(15);
    const zero = await plan({
      project: project('<option name="overleafAutoPullMinutes" value="0"/>'),
    });
    expect(zero.settings).toEqual([]);
    expect(reasons(zero)['overleafAutoPullMinutes']).toBe('unchanged');
  });

  it('skips a boolean flag that is not a boolean', async () => {
    const result = await plan({
      project: project('<option name="onboardingCompiled" value="yes"/>'),
    });
    expect(result.state).toEqual([]);
    expect(reasons(result)['onboardingCompiled']).toBe('invalid');
  });

  it('skips an option that holds a list instead of a text', async () => {
    const result = await plan({
      project: project('<option name="manuscriptRoot"><list><option value="a"/></list></option>'),
    });
    expect(result.settings).toEqual([]);
    expect(reasons(result)['manuscriptRoot']).toBe('invalid');
  });

  it('maps the dismissals and the paper template to state', async () => {
    const result = await plan({
      project: project(
        '<option name="doNotAskAboutInit" value="true"/><option name="missingValuesFileDismissed" value="true"/><option name="paperTemplate" value="acm"/><option name="overleafLastSyncedCommit" value="abc123"/>',
      ),
    });
    expect(stateOf(result)).toEqual({
      'acadus.dismissed.init': true,
      'acadus.dismissed.missingValuesFile': true,
      'acadus.paperTemplate': 'acm',
      'acadus.overleaf.lastSyncedCommit': 'abc123',
    });
  });

  it('skips the plain template, which is the default', async () => {
    const result = await plan({ project: project('<option name="paperTemplate" value="plain"/>') });
    expect(result.state).toEqual([]);
  });

  it('imports one half of the agents record and keeps the other half', async () => {
    const state = new InMemoryStateStore({
      'acadus.kb.agentsConnected': { path: '', version: '' },
    });
    const result = await plan(
      { project: project('<option name="knowledgeBaseAgentsConnectedVersion" value="2.0.0"/>') },
      context({ state }),
    );
    expect(stateOf(result)['acadus.kb.agentsConnected']).toEqual({ path: '', version: '2.0.0' });
  });

  it('explains every dropped option', async () => {
    const result = await plan({
      project: project(
        '<option name="compileAfterPropagate" value="true"/><option name="texifySuggestionDismissed" value="true"/>',
      ),
    });
    expect(result.skipped.map((s) => s.reason)).toEqual(['no-counterpart', 'no-counterpart']);
    expect(result.skipped.every((s) => (s.detail ?? '').length > 10)).toBe(true);
  });
});

describe('what VS Code already has', () => {
  it('skips a value equal to the default and a value equal to the user setting', async () => {
    const settings = new InMemorySettings({ user: { 'acadus.latex.pdfSync': 'auto' } });
    const result = await plan(
      { project: project('<option name="latexPdfSync" value="AUTO"/>') },
      context({ settings }),
    );
    expect(result.settings).toEqual([]);
    expect(reasons(result)['latexPdfSync']).toBe('unchanged');
  });

  it('writes a value that differs from the user setting into the workspace', async () => {
    const settings = new InMemorySettings({ user: { 'acadus.latex.pdfSync': 'off' } });
    const result = await plan(
      { project: project('<option name="latexPdfSync" value="AUTO"/>') },
      context({ settings }),
    );
    expect(settingsOf(result)).toEqual({ 'acadus.latex.pdfSync': 'auto' });
  });

  it('skips a value the workspace already sets, equal or different, and never overwrites', async () => {
    const settings = new InMemorySettings({
      workspace: { 'acadus.latex.pdfSync': 'off', 'acadus.manuscript.root': 'chapters/' },
    });
    const result = await plan(
      {
        project: project(
          '<option name="latexPdfSync" value="AUTO"/><option name="manuscriptRoot" value="chapters/"/>',
        ),
      },
      context({ settings }),
    );
    expect(result.settings).toEqual([]);
    expect(reasons(result)).toEqual({ latexPdfSync: 'already-set', manuscriptRoot: 'unchanged' });
  });

  it('skips state that is already set to another value or to the same value', async () => {
    const state = new InMemoryStateStore({
      'acadus.paperTemplate': 'ieee',
      'acadus.onboarding.compiled': true,
    });
    const result = await plan(
      {
        project: project(
          '<option name="paperTemplate" value="acm"/><option name="onboardingCompiled" value="true"/>',
        ),
      },
      context({ state }),
    );
    expect(result.state).toEqual([]);
    expect(reasons(result)).toEqual({
      paperTemplate: 'already-set',
      onboardingCompiled: 'unchanged',
    });
  });
});

describe('secrets and the .idea folder', () => {
  it('never plans a secret, even when an option is named like one', async () => {
    const result = await plan({
      project: project(
        '<option name="overleafToken" value="olp_secret"/><option name="apiKey" value="sk-secret"/><option name="knowledgeBasePat" value="pat"/><option name="latexPdfSync" value="AUTO"/>',
      ),
    });
    const text = JSON.stringify(result);
    expect(text).not.toContain('olp_secret');
    expect(text).not.toContain('sk-secret');
    expect(result.settings.map((s) => s.key)).toEqual(['acadus.latex.pdfSync']);
    const secretish = /token|apikey|\.pat$/i;
    for (const key of Object.keys(SETTINGS)) expect(key.match(secretish), key).toBeNull();
  });

  it('holds no path under .idea in any planned item', async () => {
    const xml = await readFile(
      path.join(fixturesRoot, 'pycharm-project', '.idea', 'acadus.xml'),
      'utf8',
    );
    const result = await plan({ project: xml });
    expect(JSON.stringify({ settings: result.settings, state: result.state })).not.toContain(
      '.idea',
    );
  });

  it('describes the plan line by line', async () => {
    const result = await plan({
      project: project(
        '<option name="latexPdfSync" value="AUTO"/><option name="onboardingCompiled" value="true"/><option name="seededFromAppSettings" value="true"/><option name="manuscriptRoot" value="paper/"/>',
      ),
    });
    const lines = describePlan(result);
    expect(lines).toContain('  acadus.latex.pdfSync = "auto"');
    expect(lines).toContain('  acadus.onboarding.compiled = true');
    expect(lines.at(-1)).toMatch(
      /Skipped: 1 already match VS Code; 1 have no counterpart in VS Code\./,
    );
  });
});

describe('coverage of the registries', () => {
  it('knows every Kotlin field that a registry entry names for the two project classes', () => {
    for (const key of Object.keys(SETTINGS) as SettingKey[]) {
      const [owner, field] = SETTINGS[key].origin.kotlin.split('.');
      if (owner === 'AcadusProjectSettings' || owner === 'AcadusRunnerSettings') {
        expect(coveredFields(owner), key).toContain(field);
      }
    }
  });

  it('has a field for every state key that comes from AcadusProjectSettings', () => {
    const covered = coveredFields('AcadusProjectSettings');
    for (const [key, def] of Object.entries(STATE)) {
      const kotlin = (def as { kotlin?: string }).kotlin;
      const field = kotlin?.match(/^AcadusProjectSettings\.(\w+)/)?.[1];
      if (field) expect(covered, key).toContain(field);
    }
  });
});
