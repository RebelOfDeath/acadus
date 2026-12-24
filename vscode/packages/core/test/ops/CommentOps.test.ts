import { describe, expect, it } from 'vitest';
import { TOOL_SPECS } from '../../src';
import { opsProject } from './opsProject';

const TEX = 'We train the model.\nOur model beats the baseline.\n';

function project() {
  return opsProject({
    '.acadus/manifest.yaml': 'version: 1\nproducers: []\n',
    'paper/main.tex': TEX,
  });
}

interface Thread {
  id: string;
  line: number | null;
  status: string;
  textRemoved: boolean;
  messages: { agent: boolean; text: string }[];
}

describe('the comment tools', () => {
  it('let an agent start, list, read and reply, marked as from an agent', async () => {
    const p = project();
    const started = (
      await p.call('acadus_comments_start', {
        file: 'paper/main.tex',
        quote: 'beats the baseline',
        text: 'Which @run:abc123?',
      })
    ).json as Thread;
    expect(started).toMatchObject({ line: 2, status: 'open', textRemoved: false });
    expect(started.messages).toMatchObject([{ agent: true, text: 'Which @run:abc123?' }]);

    const replied = (
      await p.call('acadus_comments_reply', { threadId: started.id, text: 'Run abc123.' })
    ).json as Thread;
    expect(replied.messages.map((m) => m.agent)).toEqual([true, true]);

    const all = (await p.call('acadus_comments_list')).json as { threads: Thread[] };
    expect(all.threads.map((t) => t.id)).toEqual([started.id]);
    const one = (await p.call('acadus_comments_list', { threadId: started.id })).json;
    expect(one).toEqual({ threads: [replied], problems: [] });
    const other = (await p.call('acadus_comments_list', { file: 'paper/other.tex' })).json;
    expect(other).toEqual({ threads: [], problems: [] });
  });

  it('give both texts of a comment whose sentence was edited', async () => {
    const p = project();
    const started = (
      await p.call('acadus_comments_start', {
        file: 'paper/main.tex',
        quote: 'beats',
        text: 'Too strong?',
      })
    ).json as Thread;
    await p.platform.fs.writeFile(p.abs('paper/main.tex'), TEX.replace('beats', 'matches'));
    const listed = (await p.call('acadus_comments_list', { threadId: started.id })).json;
    expect(listed).toMatchObject({
      threads: [{ textChanged: true, textRemoved: false, quote: 'beats', currentText: 'matches' }],
    });
  });

  it('give no way to resolve, reopen, edit or delete', async () => {
    const names = TOOL_SPECS.map((s) => s.name).filter((name) => name.includes('comment'));
    expect(names.sort()).toEqual([
      'acadus_comments_list',
      'acadus_comments_reply',
      'acadus_comments_start',
    ]);
  });

  it('report a bad quote and an unknown thread as tool errors', async () => {
    const p = project();
    const start = await p.call('acadus_comments_start', {
      file: 'paper/main.tex',
      quote: 'absent',
      text: 'x',
    });
    expect(start).toMatchObject({
      isError: true,
      text: 'paper/main.tex does not contain that text. Pass it as the file has it.',
    });
    const reply = await p.call('acadus_comments_reply', { threadId: 'nope', text: 'x' });
    expect(reply).toMatchObject({ isError: true, text: "No comment thread has the id 'nope'." });
  });
});
