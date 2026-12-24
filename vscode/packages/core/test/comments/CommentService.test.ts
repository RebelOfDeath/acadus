import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CommentServiceKey } from '../../src/comments';
import { registerGroundingServices } from '../../src/grounding';
import { GITIGNORE_BLOCK } from '../../src/scaffold/texts';
import { useTempProjects } from '../../src/testing/vitest';
import { createRealWorkspace, git } from '../helpers/c7Workspace';

vi.setConfig({ testTimeout: 30_000 });

const projects = useTempProjects();

const TEX = 'We train the model.\nOur model beats the baseline.\nIt is fast.\n';

async function setup() {
  const project = await projects.create(undefined, { hostileName: true });
  await mkdir(project.resolve('paper'), { recursive: true });
  await writeFile(project.resolve('paper', 'main.tex'), TEX);
  await git(project.dir, 'init', '-q', '-b', 'main');
  await git(project.dir, 'config', 'user.name', 'Ada Lovelace');
  await git(project.dir, 'config', 'user.email', 'ada@example.org');
  const { workspace, platform } = createRealWorkspace(project.dir, {
    registrations: [registerGroundingServices],
  });
  const comments = workspace.get(CommentServiceKey);
  const at = TEX.indexOf('beats');
  const start = (text = 'By how much?') =>
    comments.start({ file: 'paper/main.tex', start: at, end: at + 'beats'.length, text });
  return { project, workspace, platform, comments, start };
}

/** Every file of the comments folder, with its content. */
async function files(dir: string): Promise<Map<string, string>> {
  const root = path.join(dir, '.acadus', 'comments');
  const found = new Map<string, string>();
  for (const thread of await readdir(root)) {
    for (const name of await readdir(path.join(root, thread))) {
      found.set(`${thread}/${name}`, await readFile(path.join(root, thread, name), 'utf8'));
    }
  }
  return found;
}

describe('CommentService', () => {
  it('writes one file for each event, with the Git name and no email address', async () => {
    const t = await setup();
    const thread = await t.start();
    expect(thread.place).toMatchObject({ line: 2, endLine: 2 });
    expect(thread.messages.map((m) => [m.author.name, m.author.agent, m.text])).toEqual([
      ['Ada Lovelace', false, 'By how much?'],
    ]);
    const first = await files(t.project.dir);
    expect([...first.keys()]).toEqual([`${thread.id}/${thread.id}.json`]);

    await t.comments.reply(thread.id, ' Two points. ', { agent: true });
    await t.comments.resolve(thread.id);
    const later = await files(t.project.dir);
    expect(later.size).toBe(3);
    for (const [name, content] of later) {
      expect(content).not.toContain('example.org');
      expect((JSON.parse(content) as { format: string }).format).toBe('acadus-comment/1');
      if (first.has(name)) expect(content).toBe(first.get(name));
    }
    const read = await t.comments.thread(thread.id);
    expect(read.status).toBe('resolved');
    expect(read.messages[1]).toMatchObject({ text: 'Two points.', author: { agent: true } });
    expect(t.platform.events.names).toContain('commentsChanged');
  });

  it('edits, deletes, resolves and reopens, also when the clock does not move', async () => {
    const t = await setup();
    const { id } = await t.start();
    await t.comments.edit(id, id, 'By how many points?');
    await t.comments.resolve(id);
    let thread = await t.comments.reopen(id);
    expect(thread.status).toBe('open');
    expect(thread.messages[0]).toMatchObject({ text: 'By how many points?', edited: true });
    expect(thread.messages[0]?.history.map((v) => v.text)).toEqual([
      'By how much?',
      'By how many points?',
    ]);
    thread = await t.comments.remove(id, id);
    expect(thread.deleted).toBe(true);
    expect((await t.comments.list()).threads).toEqual([]);
    // The text stays in the files.
    expect([...(await files(t.project.dir)).values()].join('')).toContain('By how much?');
  });

  it('lets a person change only their own messages', async () => {
    const t = await setup();
    const { id } = await t.start();
    await git(t.project.dir, 'config', 'user.name', 'Ben');
    await expect(t.comments.edit(id, id, 'x')).rejects.toThrow(
      'Only Ada Lovelace can change that message.',
    );
    await expect(t.comments.remove(id, id)).rejects.toThrow('Only Ada Lovelace');
    await expect(t.comments.edit(id, 'nothing', 'x')).rejects.toThrow('not in the thread');
  });

  it('falls back to the name of the system user', async () => {
    const t = await setup();
    await git(t.project.dir, 'config', '--unset', 'user.name');
    const { env } = t.platform;
    const expected = env.getEnv('USER') ?? env.getEnv('USERNAME');
    const author = await t.comments.author();
    if (expected) expect(author.name).toBe(expected);
    expect(author.name).not.toBe('');
  });

  it('follows the text through a rewrite of the file, and says when it was removed', async () => {
    const t = await setup();
    const { id } = await t.start();
    const file = t.project.resolve('paper', 'main.tex');
    await writeFile(file, `New intro.\n\n${TEX.replace('beats the', 'beats\r\nthe')}`);
    expect((await t.comments.thread(id)).place).toMatchObject({ line: 4 });
    await writeFile(file, TEX.replace('beats', 'matches'));
    const edited = await t.comments.thread(id);
    expect(edited.place).toMatchObject({ line: 2, current: 'matches' });
    expect(edited.anchor.quote).toBe('beats');
    // Nothing is written for it.
    expect((await files(t.project.dir)).size).toBe(1);
    await writeFile(file, TEX.replace(' beats', ''));
    expect(await t.comments.thread(id)).toMatchObject({ place: null, lost: 'gone' });
    await writeFile(file, TEX);
    expect((await t.comments.thread(id)).place).not.toBeNull();
    await (await import('node:fs/promises')).rm(file);
    expect((await t.comments.list()).threads[0]).toMatchObject({ lost: 'no file' });
  });

  it('starts a thread at a quote, and asks which one when the text is there twice', async () => {
    const t = await setup();
    await expect(
      t.comments.startAtQuote({ file: 'paper/main.tex', quote: 'model', text: 'x' }),
    ).rejects.toThrow('paper/main.tex has that text 2 times');
    await expect(
      t.comments.startAtQuote({ file: 'paper/main.tex', quote: 'absent', text: 'x' }),
    ).rejects.toThrow('does not contain that text');
    const thread = await t.comments.startAtQuote(
      { file: 'paper/main.tex', quote: 'model', occurrence: 2, text: 'x' },
      { agent: true },
    );
    expect(thread.anchor.occurrence).toBe(2);
    expect(thread.place?.line).toBe(2);
  });

  it('refuses files outside the project, other files, empty selections and long texts', async () => {
    const t = await setup();
    for (const file of ['../main.tex', '/etc/passwd', 'paper/data.csv']) {
      await expect(t.comments.start({ file, start: 0, end: 1, text: 'x' })).rejects.toThrow(
        'Comments belong to a .tex file of the project',
      );
    }
    await expect(
      t.comments.start({ file: 'paper/main.tex', start: 2, end: 2, text: 'x' }),
    ).rejects.toThrow('Select the text');
    await expect(t.start('x'.repeat(10_001))).rejects.toThrow('at most 10000');
    await expect(t.comments.reply('../x', 'y')).rejects.toThrow('No comment thread');
  });

  it('keeps and reports what it cannot read, and does not follow links', async () => {
    const t = await setup();
    const { id } = await t.start();
    const dir = t.project.resolve('.acadus', 'comments', id);
    await writeFile(path.join(dir, 'z-newer.json'), '{"format":"acadus-comment/2"}');
    await writeFile(path.join(dir, 'z-broken.json'), '<<<<<<< HEAD');
    await writeFile(path.join(dir, 'z-large.json'), ' '.repeat(70_000));
    await writeFile(path.join(dir, '.z.tmp'), 'half written');
    const outside = await projects.create(undefined, { files: { 'a.json': '{}' } });
    await symlink(outside.resolve('a.json'), path.join(dir, 'z-link.json'));
    await symlink(outside.dir, t.project.resolve('.acadus', 'comments', 'linked'));

    const before = await readdir(dir);
    const { threads, problems } = await t.comments.list();
    expect(threads.map((thread) => thread.id)).toEqual([id]);
    expect(problems.map((p) => `${path.basename(p.file)}: ${p.reason}`).sort()).toEqual([
      'linked: is not a thread folder',
      'z-broken.json: cannot be read as JSON',
      'z-large.json: is too large',
      'z-link.json: is not a comment file',
      'z-newer.json: has the format acadus-comment/2, which this version of Acadus does not know',
    ]);
    await t.comments.reply(id, 'still works');
    expect(await readdir(dir)).toEqual(expect.arrayContaining(before));
  });

  it('is not ignored by the .gitignore that Initialize writes', () => {
    expect(GITIGNORE_BLOCK).not.toMatch(/comments|^\.acadus\/?\*?$/m);
  });
});

describe('two branches that reply to one thread', () => {
  it('merge in Git without a conflict, and the thread holds both replies', async () => {
    const t = await setup();
    const { id } = await t.start();
    const commit = async (message: string) => {
      await git(t.project.dir, 'add', '-A');
      await git(t.project.dir, 'commit', '-q', '-m', message);
    };
    await commit('comment');

    await git(t.project.dir, 'checkout', '-q', '-b', 'ben');
    await t.comments.reply(id, 'From Ben');
    await commit('reply on a branch');

    await git(t.project.dir, 'checkout', '-q', 'main');
    await t.comments.reply(id, 'From Ada');
    await t.comments.resolve(id);
    await commit('reply and resolve on main');
    expect((await t.comments.thread(id)).status).toBe('resolved');

    await git(t.project.dir, 'merge', '-q', '--no-edit', 'ben');
    expect(await git(t.project.dir, 'status', '--porcelain')).toBe('');
    const { threads, problems } = await t.comments.list();
    expect(problems).toEqual([]);
    expect(threads[0]?.messages.map((m) => m.text).sort()).toEqual([
      'By how much?',
      'From Ada',
      'From Ben',
    ]);
    // Ben had not seen the resolve, so the thread is open again.
    expect(threads[0]?.status).toBe('open');
  });
});
