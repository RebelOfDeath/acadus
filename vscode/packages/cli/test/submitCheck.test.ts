import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type TempProject, writeFakeCli } from '@acadus/core/testing';
import { cli, makeHome, type Sandbox, tinyProject } from './helpers';

const FIXTURE = path.join(__dirname, '../../test-fixtures/fixtures/submit-check/report.json');

describe('acadus submit-check', () => {
  let project: TempProject;
  let home: Sandbox;
  let env: Record<string, string>;
  beforeEach(async () => {
    project = await tinyProject();
    home = await makeHome();
    const bin = project.resolve('fake-bin');
    await mkdir(bin, { recursive: true });
    const kb = await writeFakeCli(bin, 'acadus-kb', {
      body: `
let rest = args.slice();
if (rest[0] === '--version') { console.log('acadus-kb 3.2.0'); process.exit(0); }
if (rest[0] === '-q') rest = rest.slice(1);
if (rest[1] === '--help') { console.log('usage: acadus-kb submit-check [-h] file'); process.exit(0); }
const report = JSON.parse(fs.readFileSync(${JSON.stringify(FIXTURE)}, 'utf8'));
report.project = ${JSON.stringify(project.dir)};
console.log(JSON.stringify(report));
process.exit(1);
`,
    });
    env = { ACADUS_KNOWLEDGE_BASE_EXECUTABLE_PATH: kb.path };
  });
  afterEach(async () => {
    await project.dispose();
    await home.dispose();
  });

  const run = (args: string[]) =>
    cli(['submit-check', ...args], { cwd: project.dir, home: home.home, env });

  it('prints the findings with their places and rules, and exits with 1', async () => {
    const result = await run(['--no-compile', '--venue', 'neurips-2026']);
    expect(result.code).toBe(1);
    const expected = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { findings: unknown[] };
    expect(expected.findings).toHaveLength(3);
    expect(result.stdout).toContain('looks_wrong      main.tex:7: TODO is left in the text.');
    expect(result.stdout).toContain('rule: ');
    expect(result.stdout).toContain('not checked: ');
  });

  it('prints JSON with --json', async () => {
    const result = await run(['main.tex', '--no-compile', '--json']);
    const report = JSON.parse(result.stdout) as { status: string };
    expect(report.status).toBe('issues');
  });

  it('refuses two files as a usage error', async () => {
    expect((await run(['a.tex', 'b.tex'])).code).toBe(2);
  });
});
