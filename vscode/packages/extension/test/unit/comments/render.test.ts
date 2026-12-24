import { describe, expect, it } from 'vitest';
import type { LocatedThread } from '@acadus/core';
import { openCommentLink, type LinkTargets } from '../../../src/comments/openLink';
import { commentMarkdown, escapeMarkdown, threadLabel } from '../../../src/comments/render';

function commandLinks(markdown: string): unknown[] {
  return [...markdown.matchAll(/\]\(command:acadus\.comments\.openLink\?([^)]*)\)/g)].map(
    (m) => JSON.parse(decodeURIComponent(m[1]!)) as unknown,
  );
}

describe('the Markdown of a comment', () => {
  it('turns the references into command links that carry the project', () => {
    const markdown = commentMarkdown(
      'See @run:r1, @value:acc and @file:paper/a(1).tex:3 at https://example.org/x_(y).',
      '/p',
    );
    expect(commandLinks(markdown)).toEqual([
      ['/p', 'run', 'r1', null],
      ['/p', 'value', 'acc', null],
      ['/p', 'file', 'paper/a(1).tex', 3],
    ]);
    expect(markdown).toContain('](https://example.org/x_%28y%29)');
  });

  it('shows everything else as it was typed, so no other link or command can be written', () => {
    const hostile = '[x](command:workbench.action.terminal.new) <a href="command:x">y</a> $(zap)';
    const markdown = commentMarkdown(hostile, '/p');
    expect(markdown).not.toMatch(/(?<!\\)\]\(/);
    expect(markdown).not.toMatch(/(?<!\\)</);
    expect(markdown).not.toMatch(/(?<!\\)\$/);
    expect(escapeMarkdown('    code\nnext')).toBe('&nbsp;&nbsp;&nbsp;&nbsp;code  \nnext');
  });

  it('says that the text is gone and who resolved the thread', () => {
    const thread = {
      anchor: { quote: 'old words' },
      place: null,
      resolvedBy: { name: 'Ada', agent: false },
    } as unknown as LocatedThread;
    expect(threadLabel(thread)).toBe('Text removed: “old words”. Resolved by Ada');
  });
});

function targets() {
  const calls: unknown[][] = [];
  const found =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
      return Promise.resolve(args[0] !== 'missing');
    };
  const all: LinkTargets = {
    run: found('run'),
    artifact: found('artifact'),
    paper: found('paper'),
    commit: found('commit'),
    file: found('file'),
    message: (text) => {
      calls.push(['message', text]);
    },
  };
  return { all, calls };
}

describe('the links of a comment', () => {
  it('reach their target and say when there is none', async () => {
    const t = targets();
    await openCommentLink(t.all, 'figure', 'fig-1', null);
    await openCommentLink(t.all, 'file', 'paper/main.tex', 4);
    await openCommentLink(t.all, 'run', 'missing', null);
    expect(t.calls).toEqual([
      ['artifact', 'fig-1'],
      ['file', 'paper/main.tex', 4],
      ['run', 'missing'],
      ['message', "The run 'missing' was not found."],
    ]);
  });

  it('are checked again, since any command link can call the command', async () => {
    const t = targets();
    await openCommentLink(t.all, 'file', '../outside.txt', null);
    await openCommentLink(t.all, 'file', '/etc/passwd', null);
    await openCommentLink(t.all, 'commit', '--output=x', null);
    await openCommentLink(t.all, 'run', '../x', null);
    await openCommentLink(t.all, 'web', 'https://example.org', null);
    await openCommentLink(t.all, 'run', 7, null);
    expect(t.calls).toEqual([]);
  });
});
