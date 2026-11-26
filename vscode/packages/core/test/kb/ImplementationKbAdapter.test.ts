import { registerConfigServices } from '../../src/config';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NO_OPERATION } from '../../src';
import {
  FeedbackServiceKey,
  ImplementationKbKey,
  readIdea,
  registerImplementationServices,
} from '../../src/implementation';
import { KnowledgeBaseImplementationKb, registerKbServices } from '../../src/kb';
import { type KbTestOptions, type KbTestWorkspace, kbWorkspace } from './support';

async function setup(
  options: KbTestOptions = {},
  present = true,
): Promise<{ t: KbTestWorkspace; kb: KnowledgeBaseImplementationKb }> {
  const t = await kbWorkspace({
    fake: { version: '2.0.0', ...options.fake },
    registrations: [registerConfigServices, registerKbServices, registerImplementationServices],
    ...(options.settings ? { settings: options.settings } : {}),
  });
  if (present) {
    await mkdir(path.join(t.root, 'literature'), { recursive: true });
    await writeFile(path.join(t.root, 'literature', 'acadus-kb.toml'), '[kb]\nname = "t"\n');
  }
  const kb = t.workspace.get(ImplementationKbKey);
  expect(kb).toBeInstanceOf(KnowledgeBaseImplementationKb);
  return { t, kb: kb as KnowledgeBaseImplementationKb };
}

/** The knowledge base as the implementation flow of workstream C8 uses it. */
describe('ImplementationKb over the knowledge base service', () => {
  it('runs acadus-kb on the knowledge base folder and returns the result', async () => {
    const { t, kb } = await setup();

    const result = await kb.run(['ideation', 'show', 'idea-trust-probe-l5hip2'], NO_OPERATION);

    expect(result.ok).toBe(true);
    expect(result.failureMessage).toBe('');
    expect(result.json?.['kind']).toBe('idea');
    const call = (await t.fake.calls()).at(-1);
    expect(call).toEqual([
      '--kb',
      path.join(t.root, 'literature'),
      '-q',
      'ideation',
      'show',
      'idea-trust-probe-l5hip2',
    ]);
  });

  it("turns a command that fails into a result with acadus-kb's reason", async () => {
    const { kb } = await setup();
    const result = await kb.run(['ideation', 'show', 'idea-missing-aaaaaa'], NO_OPERATION);
    expect(result.ok).toBe(false);
    expect(result.failureMessage).toBe('no idea idea-missing-aaaaaa');
    expect(result.json?.['status']).toBe('failure');
  });

  it('turns a refusal of the service into a result too', async () => {
    const { kb } = await setup({}, false);
    const result = await kb.run(['ideation', 'list'], NO_OPERATION);
    expect(result.ok).toBe(false);
    expect(result.failureMessage).toContain('This project has no knowledge base at literature/');
    expect(result.json).toEqual({ status: 'failure', reason: result.failureMessage });
  });

  it('names the problem of ideation for every connection', async () => {
    const { t, kb } = await setup();
    expect(await kb.ideationProblem()).toBeUndefined();
    await t.settings.update('acadus.knowledgeBase.connection', 'server', 'workspace');
    expect(await kb.ideationProblem()).toContain('server connection');
    const old = await setup({ fake: { ideation: false } });
    expect(await old.kb.ideationProblem()).toContain('no `ideation` command');
  });

  it('gives the folder only for a local folder that holds a knowledge base', async () => {
    const { t, kb } = await setup();
    expect(await kb.folder()).toBe(path.join(t.root, 'literature'));
    await t.settings.update('acadus.knowledgeBase.connection', 'command', 'workspace');
    await t.settings.update('acadus.knowledgeBase.command', 'docker exec -i kb', 'workspace');
    expect(await kb.folder()).toBeUndefined();
    await t.settings.update('acadus.knowledgeBase.connection', 'server', 'workspace');
    expect(await kb.folder()).toBeUndefined();
    const none = await setup({}, false);
    expect(await none.kb.folder()).toBeUndefined();
  });

  it('gives the resolved program without asking for its version, and none when there is none', async () => {
    const { t, kb } = await setup();
    expect(await kb.executable()).toBe(t.fake.executable);
    expect((await t.fake.calls()).some((c) => c[0] === '--version')).toBe(false);
    t.settings.setRaw(
      'acadus.knowledgeBase.executablePath',
      path.join(t.toolDir, 'nowhere'),
      'user',
    );
    expect(await kb.executable()).toBeUndefined();
  });

  it('knows whether the MCP server has a read-only mode', async () => {
    expect(await (await setup()).kb.mcpReadOnlySupported()).toBe(false);
    expect(await (await setup({ fake: { readOnlyMcp: true } })).kb.mcpReadOnlySupported()).toBe(
      true,
    );
  });

  it('serves the idea reader of the flow', async () => {
    const { kb } = await setup();
    const idea = await readIdea(kb, 'idea-trust-probe-l5hip2', NO_OPERATION);
    expect(idea).toMatchObject({
      id: 'idea-trust-probe-l5hip2',
      title: 'Trust probe',
      version: 2,
      status: 'active',
      kbId: 'kb-3vw0f207sqhmnf7wbj3bk3fda8',
    });
    expect(idea.grounding).toEqual([
      'lovelace2024trust-5nqmw5#c3 (supports): "showing uncertainty improved calibration"',
    ]);
    expect(idea.trajectory).toEqual([
      '2026-10-01T10:00:00Z version First statement',
      '2026-10-02T10:00:00Z version Second statement',
    ]);
  });

  it('files the feedback of the flow, repeating a command with the git user when acadus-kb asks who is acting', async () => {
    const { t } = await setup();
    execFileSync('git', ['init', '-q'], { cwd: t.root });
    execFileSync('git', ['config', 'user.email', 'dev@example.org'], { cwd: t.root });
    const feedback = t.workspace.get(FeedbackServiceKey);

    const filed = await feedback.file([
      {
        kind: 'ideation-edit',
        ideaId: 'idea-trust-probe-l5hip2',
        type: '',
        label: '',
        statement: '-0.3 is the new statement',
        rationale: 'because',
      },
      {
        kind: 'ideation-suggest',
        ideaId: 'idea-trust-probe-l5hip2',
        type: 'question',
        label: 'NOUSER question',
        statement: 'Why?',
        rationale: 'r',
      },
    ]);

    expect(filed.map((f) => f.id)).toEqual([
      '2026-10-31-ideation-edit-p1',
      '2026-10-31-ideation-suggest-p3',
    ]);
    const calls = await t.fake.proposalCalls();
    expect(calls[0]).toEqual({
      command: 'propose-edit',
      args: [
        'idea-trust-probe-l5hip2',
        '--rationale=because',
        '--statement=-0.3 is the new statement',
      ],
    });
    // The second proposal was refused once ("who is acting?"), then filed with the git user.
    expect(calls).toHaveLength(3);
    expect(calls[2]?.args.at(-1)).toBe('--user=dev@example.org');
  });

  it('names a proposal that acadus-kb refuses', async () => {
    const { t } = await setup();
    const feedback = t.workspace.get(FeedbackServiceKey);
    await expect(
      feedback.file([
        {
          kind: 'ideation-suggest',
          ideaId: 'idea-x-aaaaaa',
          type: 'question',
          label: 'BROKEN one',
          statement: 's',
          rationale: 'r',
        },
      ]),
    ).rejects.toThrow("Filing the proposal 'BROKEN one' failed: the idea moved to a later version");
  });

  it('is registered once per workspace, next to the knowledge base service', async () => {
    const { t, kb } = await setup();
    expect(t.workspace.get(ImplementationKbKey)).toBe(kb);
  });
});
