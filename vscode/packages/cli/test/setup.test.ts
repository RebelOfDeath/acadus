import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTempProject, type TempProject } from '@acadus/core/testing';
import { cli, makeHome, type Sandbox } from './helpers';

interface Listed {
  project: string;
  features: { name: string; group: string; state: string; needs?: string; fix?: string | null }[];
}

describe('acadus setup', () => {
  let project: TempProject;
  let home: Sandbox;
  let bin: string;
  beforeEach(async () => {
    project = await createTempProject();
    home = await makeHome();
    bin = path.join(home.home, 'bin');
    mkdirSync(bin);
  });
  afterEach(async () => {
    await project.dispose();
    await home.dispose();
  });

  /** Only the programs of `bin` exist, so the machine's own tools do not change the result. */
  const run = (...argv: string[]) =>
    cli(['setup', ...argv], { cwd: project.dir, home: home.home, env: { PATH: bin } });
  const write = (file: string, text: string): void => {
    const target = path.join(project.dir, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  const program = (name: string): void => {
    writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 0\n');
    chmodSync(path.join(bin, name), 0o755);
  };
  const files = (...names: string[]) =>
    names.filter((name) => existsSync(path.join(project.dir, name)));

  it('lists the jobs first and the rest under Also available, and writes nothing', async () => {
    const { code, stdout, stderr } = await run();
    expect(stderr).toBe('');
    expect(code).toBe(0);
    expect(stdout.startsWith('What do you want to do?\n')).toBe(true);
    expect(stdout.indexOf('overleaf')).toBeLessThan(stdout.indexOf('Also available'));
    expect(stdout.indexOf('  pdf')).toBeGreaterThan(stdout.indexOf('Also available'));
    expect(stdout).toMatch(/^ {2}references .*Needs a \.bib file$/m);
    expect(files('.acadus', 'CLAUDE.md')).toEqual([]);
  });

  it('prints the state of each part as JSON, with the command that gets what is missing', async () => {
    write('refs.bib', '');
    const list = JSON.parse((await run('--json')).stdout) as Listed;
    const find = (name: string) => list.features.find((each) => each.name === name);
    expect(list.project).toBe(project.dir);
    expect(list.features).toHaveLength(13);
    expect(find('numbers')).toMatchObject({ group: 'job', state: 'ready' });
    expect(find('references')).toMatchObject({
      state: 'needs',
      needs: 'acadus-kb',
      fix: 'uv tool install acadus-kb',
    });
  });

  it('sets up numbers with the manuscript that is there', async () => {
    write('thesis/thesis.tex', '\\documentclass{book}\n\\begin{document}\n\\end{document}\n');
    const { code, stdout } = await run('numbers');
    expect(code).toBe(0);
    expect(stdout).toContain('Uses the manuscript thesis/thesis.tex.');
    expect(files('.acadus/manifest.yaml', 'thesis/acadus.sty', 'thesis/main.tex', 'paper')).toEqual(
      ['.acadus/manifest.yaml', 'thesis/acadus.sty'],
    );
    const list = JSON.parse((await run('--json')).stdout) as Listed;
    expect(list.features.find((each) => each.name === 'numbers')?.state).toBe('in_use');
    expect((await run('numbers')).stdout).toContain('Already in use here.');
  });

  it('sets up experiments without a manuscript, once acadus-exp is there', async () => {
    const missing = await run('experiments');
    expect(missing.code).toBe(1);
    expect(missing.stdout).toContain('Run: uv tool install acadus-exp');
    expect(files('.acadus')).toEqual([]);
    program('acadus-exp');
    expect((await run('experiments')).code).toBe(0);
    expect(files('.acadus/manifest.yaml', 'paper', 'CLAUDE.md')).toEqual(['.acadus/manifest.yaml']);
  });

  it('connects Overleaf with only a link, and keeps the token out of the output', async () => {
    write('text/main.tex', '\\documentclass{article}\n');
    const asked = await run('overleaf');
    expect(asked.code).toBe(1);
    expect(asked.stdout).toContain('--url');
    const link = 'https://git.overleaf.com/0123456789abcdef01234567';
    const { code, stdout } = await cli(['setup', 'overleaf', '--url', link], {
      cwd: project.dir,
      home: home.home,
      env: { PATH: bin, ACADUS_OVERLEAF_TOKEN: 'test-token' },
    });
    expect(code).toBe(0);
    expect(stdout).toContain('Uses the manuscript folder text/.');
    expect(stdout).toContain('overleaf_pull');
    expect(stdout).not.toContain('test-token');
    expect(readFileSync(path.join(project.dir, '.acadus/settings.json'), 'utf8')).toContain(
      '"text/"',
    );
    expect(files('.acadus/manifest.yaml')).toEqual([]);
  });

  it('does not send a whole project folder to Overleaf by itself', async () => {
    write('main.tex', '\\documentclass{article}\n');
    const { code, stdout } = await run('overleaf', '--url', 'https://git.overleaf.com/0123');
    expect(code).toBe(1);
    expect(stdout).toContain('every file');
    expect(files('.acadus')).toEqual([]);
  });

  it('names the command of the other parts, and refuses an unknown name', async () => {
    write('main.tex', '\\documentclass{article}\n');
    program('latexmk');
    expect((await run('pdf')).stdout).toContain('acadus tool compile_manuscript');
    const json = JSON.parse((await run('pdf', '--json')).stdout) as unknown;
    expect(json).toMatchObject({ feature: 'pdf', ok: true });
    const bad = await run('everything');
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain('numbers, references, figures');
  });
});
