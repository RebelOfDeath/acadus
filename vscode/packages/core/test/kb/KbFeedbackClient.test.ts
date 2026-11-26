import { describe, expect, it } from 'vitest';
import { KbFeedbackClientKey, KnowledgeBaseError } from '../../src/kb';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type KbTestWorkspace, kbWorkspace } from './support';

async function withKb(): Promise<KbTestWorkspace> {
  const t = await kbWorkspace({ fake: { version: '2.0.0' } });
  await mkdir(path.join(t.root, 'literature'), { recursive: true });
  await writeFile(path.join(t.root, 'literature', 'acadus-kb.toml'), '[kb]\nname = "t"\n');
  return t;
}

/** What the implementation flow needs to file its feedback. */
describe('KbFeedbackClient', () => {
  it('files an edit and a suggestion as proposals for a person to decide', async () => {
    const t = await withKb();
    const client = t.workspace.get(KbFeedbackClientKey);

    const edit = await client.fileEdit(
      'idea-depth-helps-j2mxzq',
      '-0.3 on the error is the new statement',
      'why',
    );
    const suggestion = await client.fileSuggestion(
      'assumption',
      'Depth is fixed',
      'The depth was fixed at 4.',
      'because',
    );

    expect(edit).toEqual({ filed: true, id: '2026-10-31-ideation-edit-p1' });
    expect(suggestion).toEqual({ filed: true, id: '2026-10-31-ideation-suggest-p2' });
    const calls = await t.fake.proposalCalls();
    // Every value is joined to its flag, so a statement that starts with a dash is not read as a flag.
    expect(calls[0]).toEqual({
      command: 'propose-edit',
      args: [
        'idea-depth-helps-j2mxzq',
        '--rationale=why',
        '--statement=-0.3 on the error is the new statement',
      ],
    });
    expect(calls[1]).toEqual({
      command: 'suggest',
      args: [
        '--type=assumption',
        '--title=Depth is fixed',
        '--statement=The depth was fixed at 4.',
        '--rationale=because',
      ],
    });
  });

  it('files a suggestion of type question when none is given', async () => {
    const t = await withKb();
    await t.workspace.get(KbFeedbackClientKey).fileSuggestion('  ', 'T', 'S', 'R');
    expect((await t.fake.proposalCalls())[0]?.args[0]).toBe('--type=question');
  });

  it('says when acadus-kb did not file a proposal', async () => {
    const t = await withKb();
    const outcome = await t.workspace
      .get(KbFeedbackClientKey)
      .fileSuggestion('question', 'DUP', 'S', 'R');
    expect(outcome).toEqual({ filed: false, note: 'dropped before' });
  });

  it('names the proposal when acadus-kb refuses it', async () => {
    const t = await withKb();
    const client = t.workspace.get(KbFeedbackClientKey);
    const error = await client.fileEdit('idea-x-aaaaaa', 'BROKEN', 'r').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KnowledgeBaseError);
    expect((error as Error).message).toBe(
      "Filing the proposal 'idea-x-aaaaaa' failed: the idea moved to a later version",
    );
    const other = await client
      .fileSuggestion('idea', 'Title BROKEN', 's', 'r')
      .catch((e: unknown) => e);
    expect((other as Error).message).toBe(
      "Filing the proposal 'Title BROKEN' failed: the idea moved to a later version",
    );
  });

  it('repeats a command with the git user when acadus-kb asks who is acting', async () => {
    const t = await withKb();
    const { execFileSync } = await import('node:child_process');
    execFileSync('git', ['init', '-q'], { cwd: t.root });
    execFileSync('git', ['config', 'user.email', 'dev@example.org'], { cwd: t.root });
    const client = t.workspace.get(KbFeedbackClientKey);

    const outcome = await client.fileSuggestion('question', 'NOUSER', 'S', 'R');

    expect(outcome.filed).toBe(true);
    const calls = await t.fake.proposalCalls();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.args.at(-1)).toBe('--user=dev@example.org');
  });

  it('reports the refusal when no git user is known either', async () => {
    const t = await withKb();
    // No repository: `git config user.email` answers nothing in this folder, whatever the global config says.
    const { execFileSync } = await import('node:child_process');
    execFileSync('git', ['init', '-q'], { cwd: t.root });
    execFileSync('git', ['config', 'user.email', ''], { cwd: t.root });
    const client = t.workspace.get(KbFeedbackClientKey);
    const error = await client.fileEdit('idea-x-aaaaaa', 'NOUSER', 'r').catch((e: unknown) => e);
    expect((error as Error).message).toContain('who is acting?');
  });

  it('needs ideation in the installed acadus-kb', async () => {
    const t = await kbWorkspace({ fake: { version: '2.0.0', ideation: false } });
    await mkdir(path.join(t.root, 'literature'), { recursive: true });
    await writeFile(path.join(t.root, 'literature', 'acadus-kb.toml'), '[kb]\nname = "t"\n');
    const error = await t.workspace
      .get(KbFeedbackClientKey)
      .fileEdit('idea-x-aaaaaa', 's', 'r')
      .catch((e: unknown) => e);
    expect((error as Error).message).toContain('no `ideation` command');
    expect(await t.fake.proposalCalls()).toEqual([]);
  });
});
