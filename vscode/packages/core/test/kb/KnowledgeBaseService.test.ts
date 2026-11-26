import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeAcadusKb, writeFakeCli } from '../../src/testing';
import {
  CLAUDE_MD_HEADING,
  KnowledgeBaseError,
  claudeMdSection,
  kbNameFromToml,
  readKnowledgeBasePathKey,
  withKnowledgeBasePath,
} from '../../src/kb';
import { kbWorkspace, tempDir } from './support';

const exists = (file: string): Promise<boolean> =>
  stat(file).then(
    () => true,
    () => false,
  );

async function failure(work: Promise<unknown>): Promise<KnowledgeBaseError> {
  try {
    await work;
  } catch (error) {
    expect(error).toBeInstanceOf(KnowledgeBaseError);
    return error as KnowledgeBaseError;
  }
  throw new Error('expected a KnowledgeBaseError');
}

/** Kotlin: `KnowledgeBaseServiceTest`, plus the cases of KB-01 to KB-11 and KB-15. */
describe('KnowledgeBaseService', () => {
  it('has the knowledge base in literature/ and off until it is created', async () => {
    const t = await kbWorkspace();
    expect(await t.kb.root()).toBe(path.join(t.root, 'literature'));
    expect(await t.kb.isPresent()).toBe(false);
    expect(await t.kb.displayPath()).toBe('literature/');
    const status = await t.kb.status();
    expect(status.present).toBe(false);
    expect(status.papers).toBe(0);
    expect(status.name).toBeUndefined();
    expect(status.external).toBe(false);
  });

  it('lets an external knowledge base win and reports it as external', async () => {
    const t = await kbWorkspace();
    const external = await tempDir('kb-external-');
    await writeFile(path.join(external, 'acadus-kb.toml'), '[kb]\nname = "Thesis"\n');

    await t.kb.link(external);

    const status = await t.kb.status();
    expect(status.present).toBe(true);
    expect(status.external).toBe(true);
    expect(status.name).toBe('Thesis');
    expect(status.root).toBe(external);
    expect(status.location).toBe(external);
    expect(t.settings.get('acadus.knowledgeBase.externalPath')).toBe(external);
    // Nothing of an outside folder is written into the project.
    expect(await exists(path.join(t.root, '.acadus', 'acadus.conf'))).toBe(false);
    expect(t.platform.events.names).toContain('knowledgeBaseChanged');
  });

  it('refuses to link a folder that is not a knowledge base', async () => {
    const t = await kbWorkspace();
    const folder = await tempDir('not-a-kb-');
    const error = await failure(t.kb.link(folder));
    expect(error.message).toBe(
      `${folder} has no acadus-kb.toml, so it is not an acadus-kb knowledge base.`,
    );
    expect(await failure(t.kb.link(path.join(folder, 'missing')))).toBeInstanceOf(
      KnowledgeBaseError,
    );
  });

  it('links a folder inside the project by writing its path into acadus.conf', async () => {
    const t = await kbWorkspace({
      files: {
        'refs/kb/acadus-kb.toml': '[kb]\nname = "Inside"\n',
        '.acadus/acadus.conf': '# my settings\nacadus.ai.provider = "none"\n',
      },
    });

    await t.kb.link(path.join(t.root, 'refs', 'kb'));

    const conf = await readFile(path.join(t.root, '.acadus', 'acadus.conf'), 'utf8');
    expect(conf).toBe(
      '# my settings\nacadus.ai.provider = "none"\nacadus.knowledge-base.path = "refs/kb"\n',
    );
    expect(t.settings.updates).toEqual([]);
    expect(await t.kb.root()).toBe(path.join(t.root, 'refs', 'kb'));
    expect((await t.kb.status()).relativePath).toBe('refs/kb');
    expect(await t.kb.displayPath()).toBe('refs/kb/');

    // Linking the same folder again changes nothing.
    await t.kb.link(path.join(t.root, 'refs', 'kb'));
    expect(await readFile(path.join(t.root, '.acadus', 'acadus.conf'), 'utf8')).toBe(conf);
  });

  it('forgets an earlier external path when it links a folder inside the project', async () => {
    const t = await kbWorkspace({
      files: { 'kb2/acadus-kb.toml': '[kb]\nname = "Two"\n' },
      workspaceSettings: { 'acadus.knowledgeBase.externalPath': '/somewhere/else' },
    });
    expect(await t.kb.root()).toBe('/somewhere/else');
    await t.kb.link(path.join(t.root, 'kb2'));
    expect(t.settings.get('acadus.knowledgeBase.externalPath')).toBe('');
    expect(await t.kb.root()).toBe(path.join(t.root, 'kb2'));
  });

  it('keeps a user-level external path out of the way with an empty workspace value', async () => {
    const t = await kbWorkspace({
      files: { 'kb2/acadus-kb.toml': '[kb]\nname = "Two"\n' },
      settings: { 'acadus.knowledgeBase.externalPath': '/user/level' },
    });
    await t.kb.link(path.join(t.root, 'kb2'));
    expect(t.settings.inspect('acadus.knowledgeBase.externalPath').user).toBe('/user/level');
    expect(await t.kb.root()).toBe(path.join(t.root, 'kb2'));
  });

  it('creates the configured folder named after the project', async () => {
    const t = await kbWorkspace();

    const root = await t.kb.create();

    expect(root).toBe(path.join(t.root, 'literature'));
    expect(await exists(path.join(root, 'acadus-kb.toml'))).toBe(true);
    expect((await t.kb.status()).name).toBe(t.workspace.name);
    const init = (await t.fake.calls()).find((c) => c.includes('init'));
    expect(init).toEqual(['-q', 'init', root, '--name', t.workspace.name]);
    expect(t.platform.events.names).toContain('knowledgeBaseChanged');
    expect((await failure(t.kb.create())).message).toBe(
      'A knowledge base already exists at literature/.',
    );
  });

  it('creates inside a git repository without its own history, and anywhere else with it', async () => {
    const plain = await kbWorkspace();
    await plain.kb.create();
    expect((await plain.fake.calls()).find((c) => c.includes('init'))).not.toContain('--no-git');

    const inGit = await kbWorkspace();
    await mkdir(path.join(inGit.root, '.git'));
    await inGit.kb.create();
    expect((await inGit.fake.calls()).find((c) => c.includes('init'))).toContain('--no-git');
  });

  it('counts a git repository above the project folder too', async () => {
    const t = await kbWorkspace();
    const parent = path.dirname(t.root);
    await mkdir(path.join(parent, '.git'), { recursive: true });
    try {
      await t.kb.create();
      expect((await t.fake.calls()).find((c) => c.includes('init'))).toContain('--no-git');
    } finally {
      const { rm } = await import('node:fs/promises');
      await rm(path.join(parent, '.git'), { recursive: true, force: true });
    }
  });

  it('clears an external path before it creates, and says when a knowledge base exists already', async () => {
    const t = await kbWorkspace({
      workspaceSettings: { 'acadus.knowledgeBase.externalPath': '/gone/away' },
    });
    const root = await t.kb.create();
    expect(root).toBe(path.join(t.root, 'literature'));
    expect(t.settings.get('acadus.knowledgeBase.externalPath')).toBe('');
  });

  it('reports a failed init with the reason', async () => {
    const t = await kbWorkspace();
    // A file where the folder should be: the fake's mkdir fails like a real init on a bad path would.
    await writeFile(path.join(t.root, 'literature'), 'a file where the folder should be');
    const error = await failure(t.kb.create());
    expect(error.message).toMatch(/^acadus-kb init failed: ./);
    expect(t.platform.events.names).not.toContain('knowledgeBaseChanged');
  });

  it('connects agents: the skill locally, and CLAUDE.md pointing at it', async () => {
    const t = await kbWorkspace();
    await t.kb.create();

    const steps = await t.kb.connectAgents();

    expect(steps).toEqual(['copy the skill', 'claude mcp add --scope local acadus-kb']);
    const install = (await t.fake.calls()).find((c) => c.includes('agent'));
    expect(install).toEqual([
      '--kb',
      path.join(t.root, 'literature'),
      '-q',
      'agent',
      'install',
      'claude',
      '--scope',
      'local',
      '--name',
      'acadus-kb',
    ]);
    expect(await exists(path.join(t.root, '.claude', 'skills', 'acadus-kb', 'SKILL.md'))).toBe(
      true,
    );
    const claudeMd = await readFile(path.join(t.root, 'CLAUDE.md'), 'utf8');
    expect(claudeMd).toBe(claudeMdSection('in `literature/`'));
    expect(claudeMd).toContain(CLAUDE_MD_HEADING);
    expect(t.platform.state.get('acadus.kb.agentsConnected')).toEqual({
      path: t.root,
      version: '1.1.0',
    });
    expect((await t.kb.status()).agentsConnected).toBe(true);

    // Connecting again does not duplicate the section.
    await t.kb.connectAgents();
    const again = await readFile(path.join(t.root, 'CLAUDE.md'), 'utf8');
    expect(again.split(CLAUDE_MD_HEADING).length - 1).toBe(1);
  });

  it('writes the CLAUDE.md section as the repository documents it, byte for byte', () => {
    const section = claudeMdSection('in `literature/`');
    // The same text as the one in the checked-in CLAUDE.md of the Acadus repositories.
    expect(section).toBe(
      '## Literature knowledge base\n\n' +
        'This project has an acadus-kb knowledge base of the papers behind it, in `literature/`. When a question\n' +
        'touches what the literature says (claims, open challenges, disagreements, how ideas connect, what\n' +
        'to read next), or a manuscript sentence needs a citation, follow the `acadus-kb` skill\n' +
        '(`.claude/skills/acadus-kb/SKILL.md`) and use the `acadus-kb` MCP tools. Cite claims as\n' +
        '`[[<paper_id>#cN]]`. Never edit files in the knowledge base folder directly; adding papers and\n' +
        "syncing are the user's commands (the Acadus knowledge base actions, or `acadus-kb add` and `sync`).\n",
    );
  });

  it('appends the section after the existing text with one blank line', async () => {
    const t = await kbWorkspace({ files: { 'CLAUDE.md': '# Project\n\nNotes.\n\n\n' } });
    await t.kb.create();
    await t.kb.connectAgents();
    expect(await readFile(path.join(t.root, 'CLAUDE.md'), 'utf8')).toBe(
      `# Project\n\nNotes.\n\n${claudeMdSection('in `literature/`')}`,
    );
  });

  it('keeps the line endings of a CRLF CLAUDE.md', async () => {
    const t = await kbWorkspace({ files: { 'CLAUDE.md': '# Project\r\n\r\nNotes.\r\n' } });
    await t.kb.create();
    await t.kb.connectAgents();
    const text = await readFile(path.join(t.root, 'CLAUDE.md'), 'utf8');
    expect(text).toBe(
      `# Project\r\n\r\nNotes.\r\n\r\n${claudeMdSection('in `literature/`').replaceAll('\n', '\r\n')}`,
    );
    // Not appended a second time.
    await t.kb.connectAgents();
    expect(await readFile(path.join(t.root, 'CLAUDE.md'), 'utf8')).toBe(text);
  });

  it('says "linked from outside this repository" for an external knowledge base', async () => {
    const t = await kbWorkspace();
    const external = await tempDir('kb-external-');
    await writeFile(path.join(external, 'acadus-kb.toml'), '[kb]\nname = "Ext"\n');
    await t.kb.link(external);
    await t.kb.connectAgents();
    expect(await readFile(path.join(t.root, 'CLAUDE.md'), 'utf8')).toContain(
      'of the papers behind it, linked from outside this repository. When',
    );
  });

  it('adds the note to a partial install and does not mark the agents as connected', async () => {
    const t = await kbWorkspace();
    await t.kb.create();
    await t.fake.agentMode('partial');

    const steps = await t.kb.connectAgents();

    expect(steps).toEqual([
      'copy the skill',
      'Claude Code was not reachable, so the server was not registered; run the command above, or Connect Agents again once `claude` is on PATH.',
    ]);
    expect(await exists(path.join(t.root, 'CLAUDE.md'))).toBe(true);
    expect(t.platform.state.get('acadus.kb.agentsConnected').path).toBe('');
    expect((await t.kb.status()).agentsConnected).toBe(false);
  });

  it('reports a failed agent install and leaves CLAUDE.md alone', async () => {
    const t = await kbWorkspace();
    await t.kb.create();
    await t.fake.agentMode('failure');
    const error = await failure(t.kb.connectAgents());
    expect(error.message).toBe('acadus-kb agent install failed: could not write the skill');
    expect(await exists(path.join(t.root, 'CLAUDE.md'))).toBe(false);
  });

  it('needs its agents reconnected after the project moved or acadus-kb was upgraded', async () => {
    const t = await kbWorkspace({ files: { 'literature/acadus-kb.toml': '[kb]\nname = "x"\n' } });
    await t.platform.state.update('acadus.kb.agentsConnected', {
      path: '/somewhere/else',
      version: '1.1.0',
    });

    const moved = await t.kb.status();
    expect(moved.agentsConnected).toBe(false);
    expect(moved.agentsNeedReconnect).toBe(true);

    // The stored version is compared once something has run `--version` in this session (PORT_NOTES).
    await t.platform.state.update('acadus.kb.agentsConnected', { path: t.root, version: '0.9.0' });
    expect((await t.kb.status()).agentsNeedReconnect).toBe(false);
    expect((await t.kb.status()).agentsConnected).toBe(true);
    await t.kb.tool();
    const upgraded = await t.kb.status();
    expect(upgraded.agentsNeedReconnect).toBe(true);
    expect(upgraded.agentsConnected).toBe(false);

    await t.platform.state.update('acadus.kb.agentsConnected', { path: t.root, version: '1.1.0' });
    expect((await t.kb.status()).agentsConnected).toBe(true);
  });

  it('is not connected without a knowledge base even when a path is stored', async () => {
    const t = await kbWorkspace();
    await t.platform.state.update('acadus.kb.agentsConnected', { path: t.root, version: '1.1.0' });
    const status = await t.kb.status();
    expect(status.agentsConnected).toBe(false);
    expect(status.agentsNeedReconnect).toBe(false);
  });

  it('takes its plans from acadus-kb', async () => {
    const t = await kbWorkspace();
    await t.kb.create();
    const plan = await t.kb.planSync();
    expect(plan).toMatchObject({ papers: 2, cards: 3, estimatedCostUsd: 0.75 });
    const add = await t.kb.planAdd(['10.1000/xyz']);
    expect(add.papers).toBe(2);
    const calls = await t.fake.calls();
    expect(calls.at(-1)).toEqual([
      '--kb',
      path.join(t.root, 'literature'),
      '-q',
      'add',
      '--plan',
      '--on-duplicate',
      'skip',
      '10.1000/xyz',
    ]);
  });

  it('turns a failed plan into a message with the reason', async () => {
    const t = await kbWorkspace();
    await mkdir(path.join(t.root, 'literature'), { recursive: true });
    await writeFile(path.join(t.root, 'literature', 'acadus-kb.toml'), '[kb]\nname = "x"\n');
    const failing = await writeFakeCli(path.join(t.toolDir, 'failing'), 'acadus-kb', {
      body: `if (args[0] === '--version') { process.stdout.write('acadus-kb 1.1.0\\n'); process.exit(0); }`,
      stdout: '{"status": "failure", "reason": "another acadus-kb writer holds the lock"}\n',
      exitCode: 1,
    });
    t.settings.setRaw('acadus.knowledgeBase.executablePath', failing.path, 'user');

    expect((await failure(t.kb.planSync())).message).toBe(
      'acadus-kb could not plan the run: another acadus-kb writer holds the lock',
    );
    expect((await failure(t.kb.planAdd(['x']))).message).toContain('could not plan the run');
    const sync = await t.kb.sync();
    expect(sync.ok).toBe(false);
    expect(sync.failureMessage()).toBe('another acadus-kb writer holds the lock');
  });

  it('needs a knowledge base for every command', async () => {
    const t = await kbWorkspace();
    expect((await failure(t.kb.planSync())).message).toContain(
      'This project has no knowledge base at literature/',
    );
    expect((await failure(t.kb.sync())).message).toContain('Set one up first');
    expect((await failure(t.kb.connectAgents())).message).toContain('Set one up first');
    expect((await failure(t.kb.webServer())).message).toContain('Set one up first');
    expect(await t.fake.calls()).toEqual([['--version']]);
  });

  it('runs sync and add with the budget as Java prints it', async () => {
    const t = await kbWorkspace();
    await t.kb.create();
    const file = path.join(t.root, 'paper one.pdf');
    await writeFile(file, '%PDF');

    expect(t.kb.budget()).toBe(5);
    await t.kb.sync();
    await t.kb.add([file]);
    await t.kb.sync(2.5);
    await t.kb.add(['10.1000/x'], 0.5);

    const root = path.join(t.root, 'literature');
    const calls = (await t.fake.calls()).filter((c) => c.includes('sync') || c.includes('add'));
    expect(calls).toEqual([
      ['--kb', root, '-q', 'sync', '--budget-usd', '5.0'],
      ['--kb', root, '-q', 'add', '--on-duplicate', 'skip', '--budget-usd', '5.0', file],
      ['--kb', root, '-q', 'sync', '--budget-usd', '2.5'],
      ['--kb', root, '-q', 'add', '--on-duplicate', 'skip', '--budget-usd', '0.5', '10.1000/x'],
    ]);
  });

  it('reads a budget that is not above 0 as 5', async () => {
    const t = await kbWorkspace();
    t.settings.setRaw('acadus.knowledgeBase.budgetUsd', 0, 'user');
    expect(t.kb.budget()).toBe(5);
    t.settings.setRaw('acadus.knowledgeBase.budgetUsd', -3, 'user');
    expect(t.kb.budget()).toBe(5);
    await t.settings.update('acadus.knowledgeBase.budgetUsd', 12, 'user');
    expect(t.kb.budget()).toBe(12);
  });

  it('reports an old acadus-kb with the upgrade command', async () => {
    const t = await kbWorkspace({ fake: { version: '1.0.0' } });
    const tool = await t.kb.tool();
    expect(tool.problem()).toBe(
      'acadus-kb 1.0.0 is too old; Acadus needs 1.1.0 or later. Upgrade with `uv tool upgrade acadus-kb`.',
    );
    expect((await failure(t.kb.create())).message).toContain('1.1.0');
    expect(await t.kb.toolProblem()).toContain('too old');
  });

  it('says how to install acadus-kb when it is missing or does not run', async () => {
    const t = await kbWorkspace();
    t.settings.setRaw(
      'acadus.knowledgeBase.executablePath',
      path.join(t.toolDir, 'nowhere'),
      'user',
    );
    const missing = await t.kb.tool();
    expect(missing.executable).toBeUndefined();
    expect(missing.problem()).toBe(
      'acadus-kb is not installed. Install it with `uv tool install git+ssh://git@github.com/JetBrains-Research/acadus-kb.git`, or set its path in Settings > Tools > Acadus.',
    );

    const broken = path.join(t.toolDir, 'broken');
    await writeFile(broken, '#!/bin/sh\nexit 3\n', { mode: 0o755 });
    if (process.platform !== 'win32') {
      t.settings.setRaw('acadus.knowledgeBase.executablePath', broken, 'user');
      const tool = await t.kb.tool();
      expect(tool.problem()).toBe(
        `acadus-kb at ${broken} does not run (\`acadus-kb --version\` failed).`,
      );
    }
  });

  it('runs --version once per executable', async () => {
    const t = await kbWorkspace();
    await t.kb.create();
    await t.kb.planSync();
    await t.kb.planSync();
    expect((await t.fake.calls()).filter((c) => c[0] === '--version')).toHaveLength(1);
  });

  it('works in a project folder with spaces and non-ASCII characters', async () => {
    const t = await kbWorkspace({ hostile: true, files: { 'a ü/b.txt': 'x' } });
    expect(t.root).toContain('项目');
    const root = await t.kb.create();
    expect(await exists(path.join(root, 'acadus-kb.toml'))).toBe(true);
    await t.kb.connectAgents();
    expect(await exists(path.join(t.root, '.claude', 'skills', 'acadus-kb', 'SKILL.md'))).toBe(
      true,
    );
    expect(await t.kb.planSync()).toMatchObject({ papers: 2 });
    expect(await t.kb.displayPath()).toBe('literature/');
  });

  it('finds the knowledge base at the key of acadus.conf in every layer', async () => {
    const t = await kbWorkspace({
      files: { '.acadus/acadus.conf': 'acadus {\n  knowledge-base { path = "nested/kb" }\n}\n' },
    });
    expect(await t.kb.root()).toBe(path.join(t.root, 'nested', 'kb'));

    const user = await kbWorkspace();
    await mkdir(path.join(user.home, '.acadus'), { recursive: true });
    await writeFile(
      path.join(user.home, '.acadus', 'acadus.conf'),
      'acadus.knowledge-base.path = "from-home"\n',
    );
    expect(await user.kb.root()).toBe(path.join(user.root, 'from-home'));
    await mkdir(path.join(user.root, '.acadus'), { recursive: true });
    await writeFile(
      path.join(user.root, '.acadus', 'acadus.conf'),
      'acadus.knowledge-base.path = refs/kb # project\n',
    );
    expect(await user.kb.root()).toBe(path.join(user.root, 'refs', 'kb'));
    await writeFile(
      path.join(user.root, '.acadus', 'acadus.conf'),
      'acadus.knowledge-base.path = ""\n',
    );
    expect(await user.kb.root()).toBe(path.join(user.root, 'literature'));
    const abs = await tempDir('abs-kb-');
    await writeFile(
      path.join(user.root, '.acadus', 'acadus.conf'),
      `acadus.knowledge-base.path = "${abs.replaceAll('\\', '\\\\')}"\n`,
    );
    expect(await user.kb.root()).toBe(abs);
  });

  it('counts papers, open proposals and reads the name', async () => {
    const t = await kbWorkspace();
    const root = path.join(t.root, 'literature');
    const put = async (rel: string, text = 'x'): Promise<void> => {
      await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
      await writeFile(path.join(root, rel), text);
    };
    await put(
      'acadus-kb.toml',
      '[provider]\nname = "not this"\n\n[kb]\nname = "Code translation"  # shown in the UI\n',
    );
    for (const n of ['a', 'b', 'c']) await put(`papers/${n}.md`);
    for (const n of ['d', 'e']) await put(`papers/2024/${n}.md`);
    await put('papers/2023/deep/f.md');
    await put('papers/readme.txt');
    await put('proposals/open/p1.md');
    await put('proposals/open/p2.json');
    await put('proposals/open/.hidden');
    await put('proposals/resolved/old.md');

    const status = await t.kb.status();

    expect(status.name).toBe('Code translation');
    expect(status.papers).toBe(6);
    expect(status.openProposals).toBe(2);
    expect(status.agentsConnected).toBe(false);
    expect(status.location).toBe('literature/');
  });

  it('reads the state of each subscription from the files acadus-kb leaves', async () => {
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    const root = path.join(t.root, 'literature');
    await mkdir(path.join(root, '.acadus-kb', 'upstreams'), { recursive: true });
    await writeFile(
      path.join(root, 'acadus-kb.toml'),
      '[kb]\nname = "p"\n\n[[upstreams]]\nname = "hax"\nurl = "https://kb.example.org/kb/hax"\n\n[[upstreams]]\nname = "lab"\npath = "../lab"\n\n[[upstreams]]\nname = "new"\npath = "../new"\n',
    );
    await writeFile(
      path.join(root, '.acadus-kb', 'upstreams', 'hax.json'),
      '{"pulled_at": "2026-10-01T10:00:00Z", "stale": {"reason": "answered 401"}, "papers": 3, "concepts": 10}',
    );
    await writeFile(
      path.join(root, '.acadus-kb', 'upstreams', 'lab.json'),
      '{"pulled_at": "2026-10-02T10:00:00Z", "stale": false}',
    );
    await writeFile(path.join(root, '.acadus-kb', 'upstreams', 'new.json'), 'not json');

    const states = (await t.kb.status()).upstreams;

    expect(
      states.map((s) => [
        s.upstream.name,
        s.stale,
        s.staleReason,
        s.pulledAt,
        s.papers,
        s.concepts,
      ]),
    ).toEqual([
      ['hax', true, 'answered 401', '2026-10-01T10:00:00Z', 3, 10],
      ['lab', false, undefined, '2026-10-02T10:00:00Z', undefined, undefined],
      ['new', false, undefined, undefined, undefined, undefined],
    ]);
  });

  it('survives a knowledge base folder it cannot read', async () => {
    const t = await kbWorkspace();
    const root = path.join(t.root, 'literature');
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, 'acadus-kb.toml'), '\u0000\u0001 not toml [[');
    const status = await t.kb.status();
    expect(status.present).toBe(true);
    expect(status.name).toBeUndefined();
    expect(status.upstreams).toEqual([]);
  });
});

describe('withKnowledgeBasePath', () => {
  it('adds the line to an empty file and after a missing newline', () => {
    expect(withKnowledgeBasePath('', 'refs/kb')).toBe('acadus.knowledge-base.path = "refs/kb"\n');
    expect(withKnowledgeBasePath('acadus.ai.provider = "none"', 'kb')).toBe(
      'acadus.ai.provider = "none"\nacadus.knowledge-base.path = "kb"\n',
    );
  });

  it('replaces the line in place and leaves the rest alone', () => {
    expect(withKnowledgeBasePath('a = 1\nacadus.knowledge-base.path = "old"\nb = 2\n', 'new')).toBe(
      'a = 1\nacadus.knowledge-base.path = "new"\nb = 2\n',
    );
    expect(withKnowledgeBasePath('  acadus.knowledge-base.path: old # c\n', 'new')).toBe(
      'acadus.knowledge-base.path = "new"\n',
    );
  });

  it('escapes backslashes and quotes, and does not read $ as a replacement pattern', () => {
    expect(withKnowledgeBasePath('', 'a"b\\c')).toBe('acadus.knowledge-base.path = "a\\"b\\\\c"\n');
    expect(withKnowledgeBasePath('acadus.knowledge-base.path = "x"\n', 'cost$&kb')).toBe(
      'acadus.knowledge-base.path = "cost$&kb"\n',
    );
  });

  it('keeps comments and CRLF endings of the lines around it', () => {
    expect(withKnowledgeBasePath('# c\r\nacadus.knowledge-base.path = "o"\r\nb = 2\r\n', 'n')).toBe(
      '# c\r\nacadus.knowledge-base.path = "n"\r\nb = 2\r\n',
    );
  });

  it('does not touch a longer key that starts the same way', () => {
    expect(withKnowledgeBasePath('acadus.knowledge-base.path-other = "x"\n', 'n')).toBe(
      'acadus.knowledge-base.path-other = "x"\nacadus.knowledge-base.path = "n"\n',
    );
  });
});

describe('kbNameFromToml', () => {
  it('reads the name from the [kb] table only', () => {
    expect(
      kbNameFromToml('[provider]\nname = "not this"\n\n[kb]\nname = "Code translation"  # shown\n'),
    ).toBe('Code translation');
    expect(kbNameFromToml('[kb]\nkind = "personal"\n')).toBeUndefined();
    expect(kbNameFromToml('[kb]\nname = ""\n')).toBeUndefined();
    expect(kbNameFromToml('name = "top"\n')).toBeUndefined();
    expect(kbNameFromToml('[kb]\r\nname = "Crlf"\r\n')).toBe('Crlf');
  });
});

describe('readKnowledgeBasePathKey', () => {
  it('reads the shapes people write', () => {
    expect(readKnowledgeBasePathKey('acadus.knowledge-base.path = "a"')).toBe('a');
    expect(readKnowledgeBasePathKey('acadus.knowledge-base.path : b')).toBe('b');
    expect(readKnowledgeBasePathKey('acadus { knowledge-base { path = "c" } }')).toBe('c');
    expect(readKnowledgeBasePathKey('acadus.knowledge-base { path = "d" }')).toBe('d');
    expect(
      readKnowledgeBasePathKey(
        'acadus {\n  knowledge-base {\n    # note\n    path = "e" // c\n  }\n}',
      ),
    ).toBe('e');
    expect(readKnowledgeBasePathKey('"acadus"."knowledge-base".path = "q"')).toBe('q');
  });

  it('lets a later assignment win and ignores other keys, comments and lists', () => {
    expect(
      readKnowledgeBasePathKey(
        'acadus.knowledge-base.path = "a"\nacadus.knowledge-base.path = "b"',
      ),
    ).toBe('b');
    expect(
      readKnowledgeBasePathKey('# acadus.knowledge-base.path = "no"\nother = 1'),
    ).toBeUndefined();
    expect(readKnowledgeBasePathKey('acadus.ai { path = "no" }')).toBeUndefined();
    expect(
      readKnowledgeBasePathKey(
        'list = [1, 2, { path = "no" }]\nacadus.knowledge-base.path = "yes"',
      ),
    ).toBe('yes');
    expect(readKnowledgeBasePathKey('')).toBeUndefined();
    expect(readKnowledgeBasePathKey('acadus.knowledge-base.path = "a\\\\b"')).toBe('a\\b');
  });

  it('does not loop on malformed text', () => {
    expect(readKnowledgeBasePathKey('}}}} {{{{ = = "')).toBeUndefined();
    expect(readKnowledgeBasePathKey('acadus.knowledge-base.path')).toBeUndefined();
    expect(readKnowledgeBasePathKey('acadus.knowledge-base.path = ')).toBe('');
  });
});
