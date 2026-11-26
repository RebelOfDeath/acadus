import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeAcadusKb } from '../../src/testing';
import { type Trajectory, TrajectoryError, TrajectoryServiceKey } from '../../src/trajectory';
import { type KbTestWorkspace, kbWorkspace } from '../kb/support';
import { IDEA, IMPL, PLAN, extendedKb, recordedKb, writeProject } from './fixtures';

/** A project folder with a knowledge base folder, and a fake acadus-kb as the CLI. */
async function withKb(options: { ideation?: boolean } = {}): Promise<KbTestWorkspace> {
  const t = await kbWorkspace({ fake: { version: '2.0.0', ideation: options.ideation ?? true } });
  await mkdir(path.join(t.root, 'literature'), { recursive: true });
  await writeFile(path.join(t.root, 'literature', 'acadus-kb.toml'), '[kb]\nname = "t"\n');
  return t;
}

const service = (t: KbTestWorkspace) => t.workspace.get(TrajectoryServiceKey);
const sidesOf = (t: Trajectory) => t.events.map((e) => e.sides.join('+'));

/** The service that asks acadus-kb through its CLI and reads the project, on the fake CLI. Kotlin: `TrajectoryServiceTest`. */
describe('TrajectoryService', () => {
  it('loads acadus-kb and the project into one timeline', async () => {
    const t = await withKb();
    await writeProject(t.root);
    await t.fake.setTrajectory(extendedKb());

    const trajectory = await service(t).load(IDEA);

    expect(trajectory.events.some((e) => e.kind === 'result' && e.inKb)).toBe(true);
    expect(trajectory.events.some((e) => e.kind === 'plan' && e.inProject && !e.inKb)).toBe(true);
    const code = trajectory.events.filter((e) => e.kind === 'code');
    expect(code).toHaveLength(1);
    expect(code[0]?.sides).toEqual(['kb', 'project']);
    expect((await t.fake.calls()).some((c) => c.includes('trajectory') && c.includes(IDEA))).toBe(
      true,
    );
  });

  it('shows the knowledge base side alone for an idea the project has never seen', async () => {
    const t = await withKb();
    await t.fake.setTrajectory(recordedKb());

    const trajectory = await service(t).load(IDEA);

    expect(trajectory.events.length).toBeGreaterThan(0);
    expect(new Set(sidesOf(trajectory))).toEqual(new Set(['kb']));
    expect(trajectory.notes.some((n) => n.startsWith('The project holds no plan'))).toBe(true);
  });

  it('shows the project side with the reason for an idea the knowledge base does not know', async () => {
    const t = await withKb();
    await writeProject(t.root);
    await t.fake.setTrajectory(
      JSON.stringify(recordedKb()).replaceAll(IDEA, 'idea-another-zzzzzz'),
    );

    const trajectory = await service(t).load(IDEA);

    expect(new Set(sidesOf(trajectory))).toEqual(new Set(['project']));
    expect(trajectory.notes).toHaveLength(1);
    expect(trajectory.notes[0]).toContain('The knowledge base gave no trajectory');
    expect(trajectory.notes[0]).toContain('no idea');
  });

  it('shows the project side when the installed acadus-kb has no ideation', async () => {
    const t = await withKb({ ideation: false });
    await writeProject(t.root);

    const trajectory = await service(t).load(IDEA);

    expect(trajectory.notes).toHaveLength(1);
    expect(trajectory.notes[0]).toContain('no `ideation` command');
    expect(new Set(sidesOf(trajectory))).toEqual(new Set(['project']));
    expect((await t.fake.calls()).some((c) => c.includes('trajectory'))).toBe(false);
  });

  it('shows the project side with a note when no knowledge base is connected', async () => {
    const t = await withKb();
    await writeProject(t.root);
    await rm(path.join(t.root, 'literature'), { recursive: true });

    const trajectory = await service(t).load(IDEA);

    expect(trajectory.notes).toHaveLength(1);
    expect(trajectory.notes[0]).toContain('only what the project holds is shown');
    expect(trajectory.events.length).toBeGreaterThan(0);
  });

  it('has no CLI to ask for a server connection, so it shows the project side', async () => {
    const t = await withKb();
    await writeProject(t.root);
    await t.settings.update('acadus.knowledgeBase.connection', 'server', 'workspace');
    await t.settings.update(
      'acadus.knowledgeBase.serverUrl',
      'https://kb.example.org',
      'workspace',
    );

    const trajectory = await service(t).load(IDEA);

    expect(trajectory.notes).toHaveLength(1);
    expect(trajectory.notes[0]).toContain('server connection');
    expect(new Set(sidesOf(trajectory))).toEqual(new Set(['project']));
  });

  it('is an error when nothing is known on either side', async () => {
    const t = await withKb();
    await t.fake.setTrajectory(recordedKb());

    const error = await service(t)
      .load('idea-nothing-zzzzzz')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(TrajectoryError);
    expect((error as Error).message).toMatch(/^Nothing is known about idea-nothing-zzzzzz: /);
    expect((error as Error).message).toContain(
      'and the project holds no plan, implementation, experiment, or run for it.',
    );
  });

  it('is an error without a knowledge base and without project files, naming why', async () => {
    const t = await kbWorkspace();
    const error = await service(t)
      .load(IDEA)
      .catch((e: unknown) => e);
    expect((error as Error).message).toContain('Nothing is known about');
    expect((error as Error).message).toContain('The knowledge base gave no trajectory');
  });

  it('refuses a blank idea', async () => {
    const t = await withKb();
    const error = await service(t)
      .load('  ')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TrajectoryError);
    expect((error as Error).message).toBe(
      'Name the idea (an id like idea-trust-calibration-probe-k3x9q2).',
    );
  });

  it('trims the idea id', async () => {
    const t = await withKb();
    await t.fake.setTrajectory(recordedKb());
    expect((await service(t).load(`  ${IDEA}\n`)).ideaId).toBe(IDEA);
  });

  it('names the idea of a plan, an implementation record and an experiment file', async () => {
    const t = await withKb();
    await writeProject(t.root);

    expect(await service(t).ideaOfFile(`.acadus/plans/${PLAN}.md`)).toBe(IDEA);
    expect(
      await service(t).ideaOfFile(path.join(t.root, `.acadus/implementations/${IMPL}.json`)),
    ).toBe(IDEA);
    expect(await service(t).ideaOfFile('.acadus/experiments/sweep.yaml')).toBe(IDEA);
    expect(await service(t).ideaOfFile('.acadus/manifest.yaml')).toBeUndefined();
    expect(await service(t).ideaOfFile('.acadus/plans/missing.md')).toBeUndefined();
    // The right folder and extension are both needed.
    expect(await service(t).ideaOfFile(`.acadus/plans/${PLAN}.json`)).toBeUndefined();
    expect(await service(t).ideaOfFile('paper/main.tex')).toBeUndefined();
  });

  it('names the first idea of an experiment file with a list of tests', async () => {
    const t = await withKb();
    await mkdir(path.join(t.root, '.acadus/experiments'), { recursive: true });
    await writeFile(
      path.join(t.root, '.acadus/experiments/two.yaml'),
      `id: two\nproducer: p\ntests:\n  - {idea: ${IDEA}, version: 1}\n  - {idea: idea-b-aaaaaa, version: 2}\nbudget: {max_runs: 1}\n`,
    );
    expect(await service(t).ideaOfFile('.acadus/experiments/two.yaml')).toBe(IDEA);
  });

  it('gives no idea for broken or empty files', async () => {
    const t = await withKb();
    await mkdir(path.join(t.root, '.acadus/experiments'), { recursive: true });
    await mkdir(path.join(t.root, '.acadus/plans'), { recursive: true });
    await mkdir(path.join(t.root, '.acadus/implementations'), { recursive: true });
    await writeFile(path.join(t.root, '.acadus/experiments/a.yaml'), ': : :');
    await writeFile(path.join(t.root, '.acadus/experiments/b.yaml'), 'id: b\n');
    await writeFile(path.join(t.root, '.acadus/experiments/c.yaml'), 'id: c\ntests: []\n');
    await writeFile(
      path.join(t.root, '.acadus/experiments/d.yaml'),
      'id: d\ntests: [{version: 1}]\n',
    );
    await writeFile(path.join(t.root, '.acadus/experiments/e.yaml'), '- a\n- b\n');
    await writeFile(path.join(t.root, '.acadus/plans/x.md'), 'no front matter');
    await writeFile(path.join(t.root, '.acadus/implementations/x.json'), '{');
    for (const f of [
      'experiments/a.yaml',
      'experiments/b.yaml',
      'experiments/c.yaml',
      'experiments/d.yaml',
      'experiments/e.yaml',
      'plans/x.md',
      'implementations/x.json',
    ]) {
      expect(await service(t).ideaOfFile(`.acadus/${f}`), f).toBeUndefined();
    }
  });

  it('works with the fake of another directory when the executable setting changes', async () => {
    const t = await withKb();
    await t.fake.setTrajectory(recordedKb());
    const other = await FakeAcadusKb.create(path.join(t.toolDir, 'other'), {
      version: '2.0.0',
      ideation: false,
    });
    t.settings.setRaw('acadus.knowledgeBase.executablePath', other.executable, 'user');
    await writeProject(t.root);
    const trajectory = await service(t).load(IDEA);
    expect(trajectory.notes[0]).toContain('no `ideation` command');
  });
});
