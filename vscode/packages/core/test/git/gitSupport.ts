import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { NodeEnvironment, NodeFileSystem, NodeProcessRunner } from '../../src/node';
import { GitHeadImpl } from '../../src/git';

/** An environment in which git ignores the user's and the system's configuration, so results do not depend on the machine. */
export function isolatedEnvironment(): NodeEnvironment {
  return new NodeEnvironment({
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_AUTHOR_NAME: 'a',
      GIT_AUTHOR_EMAIL: 'a@x',
      GIT_COMMITTER_NAME: 'a',
      GIT_COMMITTER_EMAIL: 'a@x',
      GIT_TERMINAL_PROMPT: '0',
    },
  });
}

export const nodeRunner = new NodeProcessRunner(isolatedEnvironment());
export const nodeFs = new NodeFileSystem();

export function createGitHead(): GitHeadImpl {
  return new GitHeadImpl({ process: nodeRunner, fs: nodeFs });
}

/** Run git in `dir`; fails the test with git's output when it exits non-zero. */
export async function git(dir: string, ...args: string[]): Promise<string> {
  const result = await nodeRunner.run({ argv: ['git', ...args], cwd: dir });
  if (result.exitCode !== 0) {
    throw new Error(
      `git ${args.join(' ')} failed (${String(result.exitCode)}): ${result.stdout}${result.stderr}`,
    );
  }
  return result.stdout.trim();
}

export async function initRepo(dir: string): Promise<void> {
  await git(dir, 'init', '-q', '-b', 'main');
  await git(dir, 'config', 'user.email', 'test@example.com');
  await git(dir, 'config', 'user.name', 'Test');
}

export async function put(dir: string, rel: string, content: string | Uint8Array): Promise<void> {
  const file = path.join(dir, ...rel.split('/'));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

export async function commitAll(dir: string, message = 'c'): Promise<void> {
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-q', '-m', message);
}
