import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AcadusKbResult,
  KB_INSTALL_COMMAND,
  type KnowledgeBasePlan,
  KnowledgeBaseTool,
  type NotifyOptions,
  type UpstreamPull,
} from '@acadus/core';
import {
  addToKnowledgeBase,
  checkTool,
  connectAgentsToKnowledgeBase,
  openHostedKnowledgeBase,
  openKnowledgeBase,
  pullKnowledgeBases,
  setUpKnowledgeBase,
  syncKnowledgeBase,
} from '../../../src/kb/flows';
import { kbWorkspace, recordedEnvironment, workspaceWithKb } from './support';

const TITLE = 'Literature Knowledge Base: ';
const plan = (partial: Partial<KnowledgeBasePlan> = {}): KnowledgeBasePlan => ({
  papers: 2,
  cards: 3,
  estimatedCostUsd: 0.75,
  raw: undefined,
  ...partial,
});
const ok = new AcadusKbResult(0, { status: 'success' }, '', '');
const failed = (reason: string) => new AcadusKbResult(1, { status: 'failure', reason }, '', '');
const found = new KnowledgeBaseTool('/bin/acadus-kb', '2.1.0');

function messages(prompts: { callsOf(m: 'notify'): { args: unknown }[] }): string[] {
  return prompts.callsOf('notify').map((call) => (call.args as NotifyOptions).message);
}

describe('checking acadus-kb (KB-26)', () => {
  it('offers to copy the install command when acadus-kb is missing, and does not go on', async () => {
    const t = await kbWorkspace({ executable: '/nonexistent/acadus-kb' });
    t.prompts.willConfirm(true);
    const env = recordedEnvironment(t.workspace);

    expect(await checkTool(env)).toBe(false);

    const confirm = t.prompts.callsOf('confirm')[0]?.args as {
      title: string;
      message: string;
      confirmLabel: string;
      cancelLabel: string;
    };
    expect(confirm.title).toBe('Literature Knowledge Base');
    expect(confirm.message).toContain('acadus-kb is not installed');
    expect([confirm.confirmLabel, confirm.cancelLabel]).toEqual(['Copy Install Command', 'Close']);
    expect(env.clipboard).toEqual([KB_INSTALL_COMMAND]);
  });

  it('copies nothing when the person closes the dialog', async () => {
    const t = await kbWorkspace({ executable: '/nonexistent/acadus-kb' });
    t.prompts.willConfirm(false);
    const env = recordedEnvironment(t.workspace);
    expect(await checkTool(env)).toBe(false);
    expect(env.clipboard).toEqual([]);
  });

  it('warns with the reason when acadus-kb is too old', async () => {
    const t = await kbWorkspace({ fake: { version: '1.0.0' } });
    const env = recordedEnvironment(t.workspace);
    expect(await checkTool(env)).toBe(false);
    expect(messages(t.prompts)[0]).toContain('too old');
    expect(t.prompts.callsOf('confirm')).toHaveLength(0);
  });

  it('passes with a recent acadus-kb, and checks it behind a progress that cannot be cancelled', async () => {
    const t = await kbWorkspace();
    expect(await checkTool(recordedEnvironment(t.workspace))).toBe(true);
    expect(t.prompts.progress[0]?.options).toMatchObject({
      title: 'Checking acadus-kb',
      cancellable: false,
    });
  });
});

describe('Open Knowledge Base (KB-27)', () => {
  it('runs set up when there is no knowledge base', async () => {
    const t = await kbWorkspace();
    t.prompts.willPick(undefined);
    const env = recordedEnvironment(t.workspace);
    await openKnowledgeBase(env);
    expect(t.prompts.callsOf('pick')).toHaveLength(1);
    expect(env.tabs).toEqual([]);
  });

  it('opens the tab of a present local knowledge base', async () => {
    const t = await kbWorkspace();
    await t.kb.create();
    const env = recordedEnvironment(t.workspace);
    await openKnowledgeBase(env);
    expect(env.tabs).toEqual([{ route: undefined, hosted: undefined }]);
  });

  it('opens a hosted knowledge base without checking acadus-kb', async () => {
    const { workspace, prompts } = workspaceWithKb({
      isPresent: () => Promise.resolve(true),
      connection: () => ({
        kind: 'server',
        commandPrefix: [],
        remoteRoot: '',
        serverUrl: 'https://kb.example.org',
        serverSlug: 'hall',
      }),
      tool: () => Promise.reject(new Error('must not be asked')),
    });
    const env = recordedEnvironment(workspace);
    await openKnowledgeBase(env);
    expect(env.tabs).toHaveLength(1);
    expect(prompts.callsOf('withProgress')).toHaveLength(0);
  });

  it('explains that a command connection has no tab, and opens nothing', async () => {
    const { workspace, prompts } = workspaceWithKb({
      isPresent: () => Promise.resolve(true),
      connection: () => ({
        kind: 'command',
        commandPrefix: ['docker', 'exec', '-i', 'kb'],
        remoteRoot: '/kb',
        serverUrl: '',
        serverSlug: '',
      }),
      status: () =>
        Promise.resolve({
          location: 'command: docker exec -i kb (knowledge base at /kb)',
        } as never),
    });
    const env = recordedEnvironment(workspace);
    await openKnowledgeBase(env);
    const [message] = messages(prompts);
    expect(message).toContain(
      'through a command (command: docker exec -i kb (knowledge base at /kb))',
    );
    expect(message).toContain('needs a web server on this machine');
    expect(env.tabs).toEqual([]);
  });
});

describe('Set Up Literature Knowledge Base (KB-25)', () => {
  const acadusProject = { files: { '.acadus/manifest.yaml': 'version: 1\n' } };

  it('creates one in a folder that is no Acadus project, and does not make it one', async () => {
    const t = await kbWorkspace();
    t.prompts.willPick('create');
    const env = recordedEnvironment(t.workspace);
    await setUpKnowledgeBase(env);
    expect(await t.kb.isPresent()).toBe(true);
    expect(env.commands).toEqual([]);
    expect(t.prompts.callsOf('confirm')).toHaveLength(0);
    expect(await t.workspace.platform.fs.stat(path.join(t.root, '.acadus'))).toBeUndefined();
  });

  it('links a folder inside a folder that is no Acadus project, and remembers it', async () => {
    const t = await kbWorkspace();
    const inside = path.join(t.root, 'papers');
    await mkdir(inside, { recursive: true });
    await writeFile(path.join(inside, 'acadus-kb.toml'), '[kb]\nname = "p"\n');
    t.prompts.willPick('link');
    const env = recordedEnvironment(t.workspace);
    env.folder = inside;
    await setUpKnowledgeBase(env);
    expect(await t.kb.isPresent()).toBe(true);
    expect(await t.kb.displayPath()).toBe('papers/');
    expect(
      await t.workspace.platform.fs.stat(path.join(t.root, '.acadus', 'manifest.yaml')),
    ).toBeUndefined();
  });

  it('creates the knowledge base, connects agents and offers Open Knowledge Base', async () => {
    const t = await kbWorkspace(acadusProject);
    t.prompts.willPick('create').willNotify('open');
    const env = recordedEnvironment(t.workspace);

    await setUpKnowledgeBase(env);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(
      (await readFile(path.join(t.root, 'literature', 'acadus-kb.toml'), 'utf8')).length,
    ).toBeGreaterThan(0);
    const choice = t.prompts.callsOf('pick')[0]?.args as { value: string; label: string }[];
    expect(choice.map((item) => item.label)).toEqual(['Create in literature/', 'Link Existing…']);
    const [note] = t.prompts.callsOf('notify');
    expect((note?.args as NotifyOptions).message).toBe(
      `${TITLE}Created a knowledge base in literature/. Claude Code in this project now has the acadus-kb skill and MCP server.`,
    );
    expect((note?.args as NotifyOptions).actions).toEqual([
      { id: 'open', label: 'Open Knowledge Base' },
    ]);
    expect(env.tabs).toHaveLength(1);
    const calls = await t.fake.calls();
    expect(calls.some((c) => c.includes('init'))).toBe(true);
    expect(calls.some((c) => c.includes('agent'))).toBe(true);
  });

  it('links an existing folder through the folder chooser', async () => {
    const t = await kbWorkspace(acadusProject);
    const other = path.join(t.root, '..', `linked-${path.basename(t.root)}`);
    await mkdir(other, { recursive: true });
    await writeFile(path.join(other, 'acadus-kb.toml'), '[kb]\nname = "o"\n');
    t.prompts.willPick('link');
    const env = recordedEnvironment(t.workspace);
    env.folder = other;

    await setUpKnowledgeBase(env);

    expect(await t.kb.isPresent()).toBe(true);
    expect((await t.kb.status()).external).toBe(true);
    expect(messages(t.prompts)[0]).toContain('Linked the knowledge base at');
  });

  it('keeps the setup and warns when connecting agents fails', async () => {
    const t = await kbWorkspace(acadusProject);
    await t.fake.agentMode('failure');
    t.prompts.willPick('create');
    const env = recordedEnvironment(t.workspace);

    await setUpKnowledgeBase(env);

    const note = t.prompts.callsOf('notify')[0]?.args as NotifyOptions;
    expect(note.level).toBe('warning');
    expect(note.message).toContain(
      'Created a knowledge base in literature/. Connecting agents failed:',
    );
    expect(note.message).toContain('Use Connect Agents to Knowledge Base to retry.');
    expect(await t.kb.isPresent()).toBe(true);
  });

  it('does nothing when the choice is dismissed, and opens the tab when one is present', async () => {
    const t = await kbWorkspace(acadusProject);
    t.prompts.willPick(undefined);
    const env = recordedEnvironment(t.workspace);
    await setUpKnowledgeBase(env);
    expect(await t.kb.isPresent()).toBe(false);
    await t.kb.create();
    await setUpKnowledgeBase(env);
    expect(env.tabs).toHaveLength(1);
  });

  it('reports a failure to create as an error', async () => {
    const { workspace, prompts } = workspaceWithKb({
      isPresent: () => Promise.resolve(false),
      tool: () => Promise.resolve(found),
      needsServerFeatures: () => Promise.resolve(false),
      displayPath: () => Promise.resolve('literature/'),
      create: () => Promise.reject(new Error('could not create it')),
    });
    await workspace.platform.fs.mkdir(workspace.resolve('.acadus'), { recursive: true });
    prompts.willPick('create');
    await setUpKnowledgeBase(recordedEnvironment(workspace));
    const note = prompts.callsOf('notify')[0]?.args as NotifyOptions;
    expect(note).toMatchObject({ level: 'error', message: `${TITLE}could not create it` });
  });
});

describe('Sync Knowledge Base (KB-30)', () => {
  it('shows the estimate before it spends anything, and runs only after Run', async () => {
    const t = await kbWorkspace();
    await t.kb.create();
    t.prompts.willConfirm(true).willNotify('open');
    const env = recordedEnvironment(t.workspace);

    await syncKnowledgeBase(env);

    const confirm = t.prompts.callsOf('confirm')[0]?.args as {
      title: string;
      message: string;
      level: string;
      confirmLabel: string;
    };
    expect(confirm).toMatchObject({
      title: 'Sync the knowledge base?',
      level: 'cost',
      confirmLabel: 'Run',
    });
    expect(confirm.message).toBe(
      'Papers to add: 2\nCards to compute: 3\nEstimated cost: $0.75 (this run stops starting model calls at $5.00)',
    );
    const calls = (await t.fake.calls()).filter((c) => c.includes('sync'));
    expect(calls.map((c) => c.join(' '))).toEqual([
      expect.stringContaining('sync --plan'),
      expect.stringContaining('sync --budget-usd 5.0'),
    ]);
    expect((t.prompts.callsOf('notify')[0]?.args as NotifyOptions).message).toBe(
      `${TITLE}Sync finished.`,
    );
    expect(env.tabs).toHaveLength(1);
  });

  it('runs nothing when the person cancels the confirmation', async () => {
    const t = await kbWorkspace();
    await t.kb.create();
    t.prompts.willConfirm(false);
    await syncKnowledgeBase(recordedEnvironment(t.workspace));
    const calls = (await t.fake.calls()).filter((c) => c.includes('sync'));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('--plan');
    expect(messages(t.prompts)).toEqual([]);
  });

  it('says there is nothing to sync, with no question', async () => {
    const { workspace, prompts } = workspaceWithKb({
      tool: () => Promise.resolve(found),
      needsServerFeatures: () => Promise.resolve(false),
      planSync: () => Promise.resolve(plan({ papers: 0, cards: 0, estimatedCostUsd: 0 })),
    });
    await syncKnowledgeBase(recordedEnvironment(workspace));
    expect(messages(prompts)).toEqual([
      `${TITLE}The knowledge base is up to date; there is nothing to sync.`,
    ]);
    expect(prompts.callsOf('confirm')).toHaveLength(0);
  });

  it('asks when only the cost is not zero', async () => {
    const { workspace, prompts } = workspaceWithKb({
      tool: () => Promise.resolve(found),
      needsServerFeatures: () => Promise.resolve(false),
      planSync: () => Promise.resolve(plan({ papers: 0, cards: 0, estimatedCostUsd: 0.01 })),
      budget: () => 5,
    });
    await syncKnowledgeBase(recordedEnvironment(workspace));
    expect(prompts.callsOf('confirm')).toHaveLength(1);
  });

  it('reports a failed sync as an error with the reason', async () => {
    const { workspace, prompts } = workspaceWithKb({
      tool: () => Promise.resolve(found),
      needsServerFeatures: () => Promise.resolve(false),
      planSync: () => Promise.resolve(plan()),
      budget: () => 5,
      sync: () => Promise.resolve(failed('the model did not answer')),
    });
    prompts.willConfirm(true);
    await syncKnowledgeBase(recordedEnvironment(workspace));
    expect(prompts.callsOf('notify')[0]?.args).toMatchObject({
      level: 'error',
      message: `${TITLE}Sync did not finish: the model did not answer`,
    });
  });

  it('shows the message of a plan that could not be made, and stays silent when cancelled', async () => {
    const broken = workspaceWithKb({
      tool: () => Promise.resolve(found),
      needsServerFeatures: () => Promise.resolve(false),
      planSync: () => Promise.reject(new Error('acadus-kb could not plan the run: no index')),
    });
    await syncKnowledgeBase(recordedEnvironment(broken.workspace));
    expect(messages(broken.prompts)).toEqual([
      `${TITLE}acadus-kb could not plan the run: no index`,
    ]);

    const cancelled = workspaceWithKb({
      tool: () => Promise.resolve(found),
      needsServerFeatures: () => Promise.resolve(false),
      planSync: async (operation) => {
        cancelled.prompts.progress.at(-1)?.cancel();
        void operation;
        return plan();
      },
    });
    await syncKnowledgeBase(recordedEnvironment(cancelled.workspace));
    expect(messages(cancelled.prompts)).toEqual([]);
    expect(cancelled.prompts.callsOf('confirm')).toHaveLength(0);
  });
});

describe('Add to Knowledge Base (KB-31)', () => {
  it('plans only the PDF and BibTeX files and counts them in the question', async () => {
    const planned: (readonly string[])[] = [];
    const { workspace, prompts } = workspaceWithKb({
      tool: () => Promise.resolve(found),
      needsServerFeatures: () => Promise.resolve(false),
      planAdd: (items) => {
        planned.push(items);
        return Promise.resolve(plan({ papers: 2 }));
      },
      budget: () => 5,
      add: () => Promise.resolve(ok),
    });
    prompts.willConfirm(true);
    await addToKnowledgeBase(recordedEnvironment(workspace), [
      '/p/a.pdf',
      '/p/notes.txt',
      '/p/refs.BIB',
      '/p/B.PDF',
    ]);
    expect(planned).toEqual([['/p/a.pdf', '/p/refs.BIB', '/p/B.PDF']]);
    const confirm = prompts.callsOf('confirm')[0]?.args as { title: string; message: string };
    expect(confirm.title).toBe('Add 3 file(s) to the knowledge base?');
    expect(confirm.message).toContain(
      'Files that likely duplicate a paper already there are skipped.',
    );
    expect(confirm.message).toContain('Estimated cost: $0.75');
    expect(messages(prompts)).toEqual([`${TITLE}Added the papers.`]);
  });

  it('does nothing for a selection without a PDF or BibTeX file', async () => {
    const { workspace, prompts } = workspaceWithKb({});
    await addToKnowledgeBase(recordedEnvironment(workspace), ['/p/notes.txt']);
    expect(prompts.calls).toEqual([]);
  });

  it('adds nothing when the person says no, and names a failure of the run', async () => {
    let added = 0;
    const base = {
      tool: () => Promise.resolve(found),
      needsServerFeatures: () => Promise.resolve(false),
      planAdd: () => Promise.resolve(plan()),
      budget: () => 5,
    };
    const no = workspaceWithKb({ ...base, add: () => Promise.resolve(void added++ as never) });
    await addToKnowledgeBase(recordedEnvironment(no.workspace), ['/p/a.pdf']);
    expect(added).toBe(0);

    const bad = workspaceWithKb({ ...base, add: () => Promise.resolve(failed('disk full')) });
    bad.prompts.willConfirm(true);
    await addToKnowledgeBase(recordedEnvironment(bad.workspace), ['/p/a.pdf']);
    expect(bad.prompts.callsOf('notify')[0]?.args).toMatchObject({
      level: 'error',
      message: `${TITLE}Adding did not finish: disk full`,
    });
  });

  it('runs against the fake acadus-kb with the plan call receiving only the two PDFs', async () => {
    const t = await kbWorkspace();
    await t.kb.create();
    t.prompts.willConfirm(true).willNotify(undefined);
    const dir = t.root;
    await writeFile(path.join(dir, 'one.pdf'), '%PDF');
    await writeFile(path.join(dir, 'two.PDF'), '%PDF');
    await addToKnowledgeBase(recordedEnvironment(t.workspace), [
      path.join(dir, 'one.pdf'),
      path.join(dir, 'two.PDF'),
      path.join(dir, 'x.txt'),
    ]);
    const plans = (await t.fake.calls()).filter((c) => c.includes('add') && c.includes('--plan'));
    expect(plans).toHaveLength(1);
    expect(plans[0]?.filter((a) => a.endsWith('.pdf') || a.endsWith('.PDF'))).toHaveLength(2);
    expect(plans[0]?.some((a) => a.endsWith('x.txt'))).toBe(false);
  });
});

describe('Pull Subscribed Knowledge Bases (KB-29)', () => {
  const pulls: UpstreamPull[] = [
    { name: 'hall', status: 'pulled', reason: undefined, papers: 3, concepts: 10 },
    {
      name: 'lab',
      status: 'stale',
      reason: 'server answered 401',
      papers: undefined,
      concepts: undefined,
    },
  ];
  const base = {
    tool: () => Promise.resolve(found),
    needsServerFeatures: () => Promise.resolve(true),
  };

  it('lists every subscription with its status as an information message when all went through', async () => {
    const { workspace, prompts } = workspaceWithKb({
      ...base,
      pull: () => Promise.resolve({ result: ok, pulls: pulls.slice(0, 1) }),
    });
    await pullKnowledgeBases(recordedEnvironment(workspace));
    expect(prompts.callsOf('notify')[0]?.args).toMatchObject({
      level: 'info',
      message: `${TITLE}Pull finished.\nhall: pulled`,
    });
  });

  it('is a warning with the statuses and reasons when a subscription did not pull', async () => {
    const { workspace, prompts } = workspaceWithKb({
      ...base,
      pull: () => Promise.resolve({ result: failed('partial'), pulls }),
    });
    await pullKnowledgeBases(recordedEnvironment(workspace));
    expect(prompts.callsOf('notify')[0]?.args).toMatchObject({
      level: 'warning',
      message: `${TITLE}Pull did not finish for every subscription.\nhall: pulled\nlab: stale (server answered 401)`,
    });
  });

  it('shows the failure of the command when there is no per-subscription summary', async () => {
    const { workspace, prompts } = workspaceWithKb({
      ...base,
      pull: () => Promise.resolve({ result: failed('no network'), pulls: [] }),
    });
    await pullKnowledgeBases(recordedEnvironment(workspace));
    expect((prompts.callsOf('notify')[0]?.args as NotifyOptions).message).toBe(
      `${TITLE}Pull did not finish for every subscription.\nno network`,
    );
  });

  it('runs against the fake acadus-kb: one result row per subscription', async () => {
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    await t.kb.create();
    await writeFile(
      path.join(t.root, 'literature', 'acadus-kb.toml'),
      '[kb]\nname = "t"\n\n[[upstreams]]\nname = "hall"\npath = "/x"\n',
    );
    await pullKnowledgeBases(recordedEnvironment(t.workspace));
    expect(messages(t.prompts)[0]).toMatch(
      /^Literature Knowledge Base: Pull finished\.\nhall: pulled/,
    );
  });
});

describe('Connect Agents to Knowledge Base (KB-32)', () => {
  it('lists the steps taken', async () => {
    const t = await kbWorkspace();
    await t.kb.create();
    await connectAgentsToKnowledgeBase(recordedEnvironment(t.workspace));
    const [message] = messages(t.prompts);
    expect(message).toMatch(
      /^Literature Knowledge Base: Claude Code in this project now has the acadus-kb skill and MCP server:\n/,
    );
  });
});

describe('Open Subscribed Knowledge Base (KB-28)', () => {
  const hosted = [
    { server: 'https://kb.example.org', slug: 'hall', name: 'hall' },
    { server: 'https://kb.example.org', slug: 'lab', name: 'lab' },
  ];

  it('warns when nothing is subscribed', async () => {
    const { workspace, prompts } = workspaceWithKb({ hostedKbs: () => Promise.resolve([]) });
    const env = recordedEnvironment(workspace);
    await openHostedKnowledgeBase(env);
    expect(prompts.callsOf('notify')[0]?.args).toMatchObject({ level: 'warning' });
    expect(env.tabs).toEqual([]);
  });

  it('opens a single choice directly', async () => {
    const { workspace } = workspaceWithKb({ hostedKbs: () => Promise.resolve(hosted.slice(0, 1)) });
    const env = recordedEnvironment(workspace);
    await openHostedKnowledgeBase(env);
    expect(env.tabs).toEqual([{ route: '', hosted: hosted[0] }]);
  });

  it('lists several as name (url) and opens the chosen one', async () => {
    const { workspace, prompts } = workspaceWithKb({ hostedKbs: () => Promise.resolve(hosted) });
    prompts.willPick((items) => items[1]?.value);
    const env = recordedEnvironment(workspace);
    await openHostedKnowledgeBase(env);
    const items = prompts.callsOf('pick')[0]?.args as { label: string }[];
    expect(items.map((i) => i.label)).toEqual([
      'hall (https://kb.example.org/kb/hall)',
      'lab (https://kb.example.org/kb/lab)',
    ]);
    expect(env.tabs).toEqual([{ route: '', hosted: hosted[1] }]);
  });
});

describe('the derived folder is kept out of search and file watching (KB-08)', () => {
  const acadusProject = { files: { '.acadus/manifest.yaml': 'version: 1\n' } };

  it('is hidden after Create and after Link, and not when the person dismisses the choice', async () => {
    const t = await kbWorkspace(acadusProject);
    t.prompts.willPick('create');
    const env = recordedEnvironment(t.workspace);
    await setUpKnowledgeBase(env);
    expect(env.hidden).toBe(1);

    const u = await kbWorkspace(acadusProject);
    const other = path.join(u.root, '..', `linked-${path.basename(u.root)}`);
    await mkdir(other, { recursive: true });
    await writeFile(path.join(other, 'acadus-kb.toml'), '[kb]\nname = "o"\n');
    u.prompts.willPick('link');
    const linking = recordedEnvironment(u.workspace);
    linking.folder = other;
    await setUpKnowledgeBase(linking);
    expect(linking.hidden).toBe(1);

    const v = await kbWorkspace(acadusProject);
    v.prompts.willPick(undefined);
    const dismissed = recordedEnvironment(v.workspace);
    await setUpKnowledgeBase(dismissed);
    expect(dismissed.hidden).toBe(0);
  });

  it('does not undo the setup when the settings cannot be written', async () => {
    const t = await kbWorkspace(acadusProject);
    t.prompts.willPick('create');
    const env = recordedEnvironment(t.workspace);
    env.hideDerivedFolder = () => Promise.reject(new Error('settings are read-only'));
    await setUpKnowledgeBase(env);
    expect(await t.kb.isPresent()).toBe(true);
    expect(messages(t.prompts)[0]).toContain('Created a knowledge base in literature/.');
  });
});

describe('a connection that is not filled in is said so (KB-37)', () => {
  it('names the missing command prefix, and does not claim acadus-kb is not installed', async () => {
    const t = await kbWorkspace();
    await t.settings.update('acadus.knowledgeBase.connection', 'command', 'workspace');
    const env = recordedEnvironment(t.workspace);
    expect(await checkTool(env)).toBe(false);
    expect(messages(t.prompts)).toEqual([
      `${TITLE}A command connection needs the command prefix, for example docker exec -i NAME.`,
    ]);
    expect(t.prompts.callsOf('confirm')).toEqual([]);
    expect(env.clipboard).toEqual([]);
  });

  it('names the missing slug of a server connection', async () => {
    const t = await kbWorkspace();
    await t.settings.update('acadus.knowledgeBase.connection', 'server', 'workspace');
    await t.settings.update(
      'acadus.knowledgeBase.serverUrl',
      'https://kb.example.org',
      'workspace',
    );
    expect(await checkTool(recordedEnvironment(t.workspace))).toBe(false);
    expect(messages(t.prompts)).toEqual([
      `${TITLE}A server connection needs the knowledge base's slug.`,
    ]);
  });
});
