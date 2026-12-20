import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTempProject, type TempProject } from '@acadus/core/testing';
import { cli, makeHome, type Sandbox } from './helpers';

describe('acadus init', () => {
  let project: TempProject;
  let home: Sandbox;
  beforeEach(async () => {
    project = await createTempProject();
    home = await makeHome();
  });
  afterEach(async () => {
    await project.dispose();
    await home.dispose();
  });

  it('scaffolds an Acadus project in the current folder', async () => {
    const run = await cli(['init'], { cwd: project.dir, home: home.home });
    expect(run.stderr).toBe('');
    expect(run.code).toBe(0);
    expect(run.stdout).toContain('Initialized');
    for (const file of [
      '.acadus/manifest.yaml',
      'paper/main.tex',
      'CLAUDE.md',
      'requirements.txt',
    ]) {
      expect(existsSync(path.join(project.dir, file)), file).toBe(true);
    }
    expect(readFileSync(path.join(project.dir, 'requirements.txt'), 'utf8')).toContain(
      'acadus-exp',
    );
    // The manuscript folder is recorded where the next command finds it.
    const settings = JSON.parse(
      readFileSync(path.join(project.dir, '.acadus', 'settings.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(settings['acadus.manuscript.root']).toBe('paper/');
  });

  it('creates nothing with --dry-run and leaves existing files alone on a second run', async () => {
    const dry = await cli(['init', '--dry-run'], { cwd: project.dir, home: home.home });
    expect(dry.code).toBe(0);
    expect(dry.stdout).toContain('Would create');
    expect(existsSync(path.join(project.dir, '.acadus'))).toBe(false);

    await cli(['init'], { cwd: project.dir, home: home.home });
    const again = await cli(['init'], { cwd: project.dir, home: home.home });
    expect(again.code).toBe(0);
    expect(again.stdout).toContain('Nothing to create');
  });

  it('lists templates and refuses an unknown one with the valid ids', async () => {
    const list = await cli(['init', '--list-templates'], { cwd: project.dir, home: home.home });
    expect(list.code).toBe(0);
    expect(list.stdout).toMatch(/^plain\s/m);

    const bad = await cli(['init', '--template', 'nonsense'], {
      cwd: project.dir,
      home: home.home,
    });
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("Unknown template 'nonsense'");
    expect(bad.stderr).toContain('plain');
  });

  it('takes the project folder from --project', async () => {
    const elsewhere = await createTempProject();
    try {
      const run = await cli(['init', '-C', elsewhere.dir, '--manuscript-root', 'manuscript'], {
        cwd: project.dir,
        home: home.home,
      });
      expect(run.code).toBe(0);
      expect(existsSync(path.join(elsewhere.dir, 'manuscript', 'main.tex'))).toBe(true);
      expect(existsSync(path.join(project.dir, '.acadus'))).toBe(false);
    } finally {
      await elsewhere.dispose();
    }
  });
});

describe('the command line', () => {
  it('shows help, the version and usage errors', async () => {
    const home = await makeHome();
    const project = await createTempProject();
    try {
      const help = await cli(['--help'], { cwd: project.dir, home: home.home });
      expect(help.code).toBe(0);
      expect(help.stdout).toContain('acadus regenerate');
      const version = await cli(['--version'], { cwd: project.dir, home: home.home });
      expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
      const none = await cli([], { cwd: project.dir, home: home.home });
      expect(none.code).toBe(2);
      const unknown = await cli(['frobnicate'], { cwd: project.dir, home: home.home });
      expect(unknown.code).toBe(2);
      expect(unknown.stderr).toContain("Unknown command 'frobnicate'");
      const badFlag = await cli(['status', '--bogus'], { cwd: project.dir, home: home.home });
      expect(badFlag.code).toBe(2);
    } finally {
      await project.dispose();
      await home.dispose();
    }
  });
});
