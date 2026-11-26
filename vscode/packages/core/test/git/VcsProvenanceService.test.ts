import { describe, expect, it } from 'vitest';
import { registerGitServices, VcsProvenanceServiceKey } from '../../src/git';
import { NodeFileSystem } from '../../src/node';
import { createTestWorkspace } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { commitAll, git, initRepo, nodeRunner, put } from './gitSupport';

const projects = useTempProjects();

async function serviceFor(root: string) {
  const { workspace } = createTestWorkspace({
    root,
    platform: { fs: new NodeFileSystem(), process: nodeRunner },
    registrations: [registerGitServices],
  });
  return workspace.get(VcsProvenanceServiceKey);
}

describe('VcsProvenanceService (RUN-40)', () => {
  it('gives the first seven characters of HEAD', async () => {
    const project = await projects.create();
    await initRepo(project.dir);
    await put(project.dir, 'a.txt', 'a');
    await commitAll(project.dir);
    const service = await serviceFor(project.dir);
    const full = await git(project.dir, 'rev-parse', 'HEAD');
    expect(await service.currentCommit()).toBe(full.slice(0, 7));
  });

  it('has no commit before the first one and outside git', async () => {
    const fresh = await projects.create();
    await initRepo(fresh.dir);
    expect(await (await serviceFor(fresh.dir)).currentCommit()).toBeNull();
    expect(await (await serviceFor(fresh.dir)).isDirty()).toBe(false);
  });

  it('is dirty for a staged or an unstaged change of a tracked file, and not for an untracked file', async () => {
    const project = await projects.create();
    await initRepo(project.dir);
    await put(project.dir, 'a.txt', 'a');
    await put(project.dir, 'b.txt', 'b');
    await commitAll(project.dir);
    const service = await serviceFor(project.dir);
    expect(await service.isDirty()).toBe(false);
    await put(project.dir, 'untracked.txt', 'u');
    expect(await service.isDirty()).toBe(false);
    await put(project.dir, 'a.txt', 'changed');
    expect(await service.isDirty()).toBe(true);
    await git(project.dir, 'add', 'a.txt');
    expect(await service.isDirty()).toBe(true);
    await git(project.dir, 'commit', '-q', '-m', 'x');
    expect(await service.isDirty()).toBe(false);
    await put(project.dir, 'b.txt', 'changed too');
    await git(project.dir, 'rm', '-q', '--cached', 'a.txt');
    expect(await service.isDirty()).toBe(true);
  });

  it('answers for the repository that holds a project folder inside a larger repository', async () => {
    const project = await projects.create();
    await initRepo(project.dir);
    await put(project.dir, 'paper/a.txt', 'a');
    await commitAll(project.dir);
    const service = await serviceFor(`${project.dir}/paper`);
    expect(await service.currentCommit()).toBe(
      (await git(project.dir, 'rev-parse', 'HEAD')).slice(0, 7),
    );
  });

  it('answers null and false when git is not installed', async () => {
    const project = await projects.create();
    const { workspace } = createTestWorkspace({
      root: project.dir,
      platform: { fs: new NodeFileSystem() },
      registrations: [registerGitServices],
    });
    const service = workspace.get(VcsProvenanceServiceKey);
    expect(await service.currentCommit()).toBeNull();
    expect(await service.isDirty()).toBe(false);
  });
});
