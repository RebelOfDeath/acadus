import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AiRewriteServiceKey, LatexRewriteProtectorKey, registerAiServices } from '../../src';
import { LaTeXRewriteProtector } from '../../src/latex/LaTeXRewriteProtector';
import { ProvenanceGraphServiceKey, type ProvenanceGraphService } from '../../src/contracts';
import { OverleafSyncServiceKey, registerOverleafServices } from '../../src/overleaf';
import { createAgentTestWorkspace } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { createRealWorkspace, FakeOverleafRemote, git } from '../helpers/c7Workspace';

vi.setConfig({ testTimeout: 30_000 });
const projects = useTempProjects();

// Audit B (rwol): a short old value ("3", "8") also occurs inside the placeholders «P3», «P8». The validator
// and the substitution fallback look at the masked text, so they replace digits inside a placeholder, the
// restore then cannot find the span, and the manuscript text comes back with a stray placeholder and a lost
// command. The Kotlin code has the same flaw (RewriteReplyValidator.degrade, SubstitutionBackend).
function setup() {
  return createAgentTestWorkspace({
    registrations: [
      registerAiServices,
      (registry: {
        register: (key: typeof LatexRewriteProtectorKey, factory: () => unknown) => void;
      }) => registry.register(LatexRewriteProtectorKey, () => LaTeXRewriteProtector),
    ],
  });
}

describe('RWR-06, RWR-09: values that collide with placeholder digits', () => {
  it.fails(
    'RWR-09 plain substitution of the value "3" does not touch the placeholder «P3»',
    async () => {
      const env = setup();
      const rewrite = env.workspace.get(AiRewriteServiceKey);
      const result = await rewrite.proposeRewrite({
        sentence: 'See \\cite{a}, \\cite{b}, \\cite{c} and 3 runs.',
        oldValue: '3',
        newValue: '4',
        isLaTeX: true,
      });
      expect(result).toBe('See \\cite{a}, \\cite{b}, \\cite{c} and 4 runs.');
    },
  );

  it.fails(
    'RWR-06 a faithful model reply for a macro-bound value "8" is not corrupted by the fallback',
    async () => {
      const env = setup();
      await env.platform.settings.update('acadus.ai.backend', 'claude-cli', 'user');
      await env.platform.settings.update(
        'acadus.agents.roles',
        { rewrite: { engine: 'fake' } },
        'user',
      );
      const rewrite = env.workspace.get(AiRewriteServiceKey);
      const sentence =
        'Here \\acadusvalue{h} units, \\ref{a} \\ref{b} \\ref{c} \\ref{d} \\ref{e} \\ref{f} \\ref{g}.';
      // The model answers with the passage unchanged: the value lives in the macro, so nothing to reword.
      env.fake.behavior = (job, handle) => {
        const match = /Original sentence: ([\s\S]*)\nOld value:/.exec(job.prompt ?? '');
        handle.complete({ status: 'succeeded', text: match?.[1] ?? '' });
      };
      const result = await rewrite.proposeRewrite({
        sentence,
        oldValue: '8',
        newValue: '16',
        isLaTeX: true,
      });
      expect(result).toBe(sentence);
    },
  );
});

describe('OVL-05, OVL-09: remote files outside the manuscript folder when the sync root is widened', () => {
  it.fails('a remote-only file at the sync root survives a pull and the next push', async () => {
    const project = await projects.create();
    const remoteDir = await projects.create(undefined, { prefix: 'acadus-remote-' });
    const scratch = await projects.create(undefined, { prefix: 'acadus-scratch-' });
    const remote = await FakeOverleafRemote.create(remoteDir.dir, scratch.dir, 'seed');
    await remote.commit({ 'README.txt': 'remote readme' });
    const graph = {
      graph: () => ({
        producers: [
          {
            id: 'gen',
            script: 'scripts/gen.py',
            interpreter: 'project',
            inputs: [],
            args: [],
            env: {},
            tests: [],
            artifacts: [{ id: 'fig', kind: 'figure' as const, path: 'figures/f.pdf' }],
          },
        ],
        bindings: [],
        fingerprints: {},
      }),
    } as unknown as ProvenanceGraphService;
    const { workspace, platform } = createRealWorkspace(project.dir, {
      registrations: [
        registerOverleafServices,
        (registry) => registry.register(ProvenanceGraphServiceKey, () => graph),
      ],
    });
    await platform.settings.update('acadus.manuscript.root', 'paper/', 'workspace');
    await platform.settings.update('acadus.overleaf.remoteUrl', remote.url, 'workspace');
    await mkdir(path.join(project.dir, 'figures'), { recursive: true });
    await writeFile(path.join(project.dir, 'figures/f.pdf'), 'fig');
    const sync = workspace.get(OverleafSyncServiceKey);
    expect((await sync.pull()).success).toBe(true);
    // The widened sync root is the project root, so the pull wrote README.txt there.
    expect(await readFile(path.join(project.dir, 'README.txt'), 'utf8')).toBe('remote readme');
    await mkdir(path.join(project.dir, 'paper'), { recursive: true });
    await writeFile(path.join(project.dir, 'paper/main.tex'), 'local');
    expect((await sync.push()).success).toBe(true);
    const check = await projects.create(undefined, { prefix: 'acadus-check-' });
    await git(check.dir, 'clone', remoteDir.dir, '.');
    await git(check.dir, 'checkout', '-B', 'main', 'origin/main');
    // The push mirrors only the manuscript folder and the extras, so the Overleaf copy of README.txt is deleted.
    expect(await readFile(path.join(check.dir, 'README.txt'), 'utf8').catch(() => undefined)).toBe(
      'remote readme',
    );
  });
});

describe('OVL-04, OVL-09: a push that stopped between staging and commit', () => {
  it.fails('does not leave every later pull and push failing on a dirty shadow clone', async () => {
    const project = await projects.create();
    const remoteDir = await projects.create(undefined, { prefix: 'acadus-remote-' });
    const scratch = await projects.create(undefined, { prefix: 'acadus-scratch-' });
    const remote = await FakeOverleafRemote.create(remoteDir.dir, scratch.dir, 'seed');
    const { workspace, platform } = createRealWorkspace(project.dir, {
      registrations: [registerOverleafServices],
    });
    await platform.settings.update('acadus.manuscript.root', 'paper/', 'workspace');
    await platform.settings.update('acadus.overleaf.remoteUrl', remote.url, 'workspace');
    const sync = workspace.get(OverleafSyncServiceKey);
    await sync.pull();
    const shadow = path.join(project.dir, '.acadus/overleaf-shadow');
    // What a cancelled or killed push leaves: the local text copied into the shadow and staged, no commit.
    await writeFile(path.join(project.dir, 'paper/main.tex'), 'local');
    await writeFile(path.join(shadow, 'main.tex'), 'local');
    await git(shadow, 'add', '-A');
    await remote.commit({ 'main.tex': 'remote2' });
    const pulled = await sync.pull();
    expect(pulled.error).toBeUndefined();
  });
});
