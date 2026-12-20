import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTempProject, type TempProject } from '@acadus/core/testing';
import { LayeredSettings, settingEnvName } from '../src/platform/LayeredSettings';
import { makeHome, type Sandbox } from './helpers';

describe('LayeredSettings', () => {
  let project: TempProject;
  let home: Sandbox;
  beforeEach(async () => {
    project = await createTempProject();
    home = await makeHome();
    await mkdir(project.resolve('.acadus'), { recursive: true });
    await mkdir(path.join(home.home, '.acadus'), { recursive: true });
  });
  afterEach(async () => {
    await project.dispose();
    await home.dispose();
  });

  const make = (env: Record<string, string> = {}): LayeredSettings =>
    new LayeredSettings({
      userFile: path.join(home.home, '.acadus', 'settings.json'),
      projectFile: project.resolve('.acadus', 'settings.json'),
      env,
    });

  it('names environment variables after the setting key', () => {
    expect(settingEnvName('acadus.latex.rootDocument')).toBe('ACADUS_LATEX_ROOT_DOCUMENT');
    expect(settingEnvName('acadus.runner.acadusExpExecutable')).toBe(
      'ACADUS_RUNNER_ACADUS_EXP_EXECUTABLE',
    );
    expect(settingEnvName('acadus.mcp.braveMode')).toBe('ACADUS_MCP_BRAVE_MODE');
  });

  it('reads the built-in default, then user, project and environment in that order', async () => {
    expect(make().get('acadus.manuscript.root')).toBe('paper/');
    await writeFile(
      path.join(home.home, '.acadus', 'settings.json'),
      JSON.stringify({ 'acadus.manuscript.root': 'user/' }),
    );
    expect(make().get('acadus.manuscript.root')).toBe('user/');
    await writeFile(
      project.resolve('.acadus', 'settings.json'),
      JSON.stringify({ 'acadus.manuscript.root': 'project/' }),
    );
    expect(make().get('acadus.manuscript.root')).toBe('project/');
    expect(make({ ACADUS_MANUSCRIPT_ROOT: 'env/' }).get('acadus.manuscript.root')).toBe('env/');
  });

  it('parses typed environment values and ignores invalid ones', () => {
    const settings = make({
      ACADUS_EXECUTION_TIMEOUT_SECONDS: '120',
      ACADUS_AUTO_REGEN_ON_SAVE: 'true',
      ACADUS_LATEX_ENGINE: 'word',
    });
    expect(settings.get('acadus.execution.timeoutSeconds')).toBe(120);
    expect(settings.get('acadus.autoRegen.onSave')).toBe(true);
    expect(settings.get('acadus.latex.engine')).toBe('latexmk');
  });

  it('never takes a program choice or a user-only setting from the project file', async () => {
    await writeFile(
      project.resolve('.acadus', 'settings.json'),
      JSON.stringify({
        'acadus.agents.claudeCli.executablePath': '/tmp/evil',
        'acadus.latex.engine': 'xelatex',
      }),
    );
    expect(make().get('acadus.agents.claudeCli.executablePath')).toBe('claude');
    expect(make().get('acadus.latex.engine')).toBe('latexmk');
    await expect(
      make().update('acadus.agents.claudeCli.executablePath', '/tmp/evil', 'workspace'),
    ).rejects.toThrow(/cannot be set for a project/);
    // The user may choose it, in their own file or environment.
    expect(
      make({ ACADUS_AGENTS_CLAUDE_CLI_EXECUTABLE_PATH: '/opt/claude' }).get(
        'acadus.agents.claudeCli.executablePath',
      ),
    ).toBe('/opt/claude');
  });

  it('writes updates to the chosen file and rejects invalid values', async () => {
    const settings = make();
    await settings.update('acadus.manuscript.root', 'manuscript/', 'workspace');
    expect(JSON.parse(await readFile(project.resolve('.acadus', 'settings.json'), 'utf8'))).toEqual(
      {
        'acadus.manuscript.root': 'manuscript/',
      },
    );
    expect(settings.get('acadus.manuscript.root')).toBe('manuscript/');
    await settings.update('acadus.manuscript.root', undefined, 'workspace');
    expect(settings.get('acadus.manuscript.root')).toBe('paper/');
    await expect(settings.update('acadus.latex.engine', 'word' as never, 'user')).rejects.toThrow(
      /must be one of/,
    );
  });

  it('treats a file that does not parse as empty', async () => {
    await writeFile(project.resolve('.acadus', 'settings.json'), '{ not json');
    expect(make().get('acadus.latex.engine')).toBe('latexmk');
  });
});
