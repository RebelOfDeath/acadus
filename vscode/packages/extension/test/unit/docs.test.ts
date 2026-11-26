import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTING_KEYS } from '@acadus/core';
import { COMMANDS } from '../../src/contributes/commands';
import { HELP_TOPICS } from '../../src/help/docs';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const userDocs = path.join(repoRoot, 'docs', 'user');

async function pages(): Promise<Map<string, string>> {
  const files = (await readdir(userDocs)).filter((name) => name.endsWith('.md')).sort();
  const out = new Map<string, string>();
  for (const file of files) out.set(file, await readFile(path.join(userDocs, file), 'utf8'));
  out.set('README.md', await readFile(path.join(repoRoot, 'README.md'), 'utf8'));
  return out;
}

/** GitHub's slug of a heading: lower case, punctuation dropped, spaces to hyphens. */
function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-');
}

function headings(text: string): Set<string> {
  const found = new Set<string>();
  let fenced = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    const match = fenced ? null : /^#{1,6}\s+(.*)$/.exec(line);
    if (match?.[1]) found.add(slug(match[1].replace(/<!--.*?-->/g, '')));
  }
  return found;
}

const all = await pages();

describe('the user documentation', () => {
  it('has the pages that the help topics open, and no topic points at a missing page', () => {
    const missing: string[] = [];
    for (const [topic, page] of Object.entries(HELP_TOPICS)) {
      const source = page === 'index.html' ? 'README.md' : page.replace(/\.html$/, '.md');
      if (!all.has(source)) missing.push(`${topic} -> ${page}`);
    }
    expect(missing).toEqual([]);
  });

  it('has one page for each topic page, and no page that no topic reaches', () => {
    const reached = new Set(Object.values(HELP_TOPICS).map((p) => p.replace(/\.html$/, '.md')));
    reached.add('index.md');
    const unreached = [...all.keys()].filter((file) => file !== 'README.md' && !reached.has(file));
    expect(unreached).toEqual([]);
  });

  it('uses no em or en dashes, no " -- ", and no "rather than"', () => {
    const offenders: string[] = [];
    for (const [file, text] of all) {
      for (const [index, line] of text.split('\n').entries()) {
        if (/[–—]| -- |rather than/.test(line)) offenders.push(`${file}:${index + 1}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('has none of the opening words and promotional words of the prose rules', () => {
    const banned =
      /\b(Notably|Importantly|Interestingly|Crucially),|\b(powerful|seamless(ly)?|robust|effortless(ly)?|comprehensive|leverag(e|es|ing)|cutting-edge|blazing)\b/i;
    const offenders: string[] = [];
    for (const [file, text] of all) {
      let fenced = false;
      for (const [index, line] of text.split('\n').entries()) {
        if (line.startsWith('```')) fenced = !fenced;
        if (!fenced && banned.test(line))
          offenders.push(`${file}:${index + 1}: ${line.slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('links to pages and sections that exist', () => {
    const broken: string[] = [];
    for (const [file, text] of all) {
      const dir = file === 'README.md' ? repoRoot : userDocs;
      for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (!target || /^(https?:|mailto:)/.test(target)) continue;
        const [relative, anchor] = target.split('#');
        const resolved = relative ? path.resolve(dir, relative) : undefined;
        const key = resolved
          ? path.relative(repoRoot, resolved).split(path.sep).join('/')
          : undefined;
        let pageText: string | undefined;
        if (key === undefined) pageText = text;
        else if (key === 'README.md') pageText = all.get('README.md');
        else if (key.startsWith('docs/user/')) pageText = all.get(path.basename(key));
        else if (/\.(md|yml|json)$|^[A-Z]+(\.md)?$/.test(key)) pageText = undefined;
        else pageText = undefined;
        const isRepoFile =
          key !== undefined && !key.startsWith('docs/user/') && key !== 'README.md';
        if (!isRepoFile && pageText === undefined) {
          broken.push(`${file}: ${target} (no such page)`);
        } else if (anchor && pageText !== undefined && !headings(pageText).has(anchor)) {
          broken.push(`${file}: ${target} (no such section)`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it('names only settings that exist, apart from keys of the HOCON file', async () => {
    // The settings of the registry and the ones a contribution fragment declares (editor, PDF viewer).
    const manifest = JSON.parse(
      await readFile(path.join(repoRoot, 'packages', 'extension', 'package.json'), 'utf8'),
    ) as {
      contributes: { configuration: { properties: Record<string, unknown> }[] };
    };
    const known = new Set<string>([
      ...SETTING_KEYS,
      ...manifest.contributes.configuration.flatMap((section) => Object.keys(section.properties)),
    ]);
    const unknown: string[] = [];
    for (const [file, text] of all) {
      for (const [, key] of text.matchAll(/`(acadus\.[A-Za-z]+(?:\.[A-Za-z]+)+)`/g)) {
        if (!key) continue;
        // `acadus.ai.context` and the `acadus.agents.roles.<role>` of the conf file are HOCON, not settings.
        if (known.has(key) || key === 'acadus.ai.context' || key.startsWith('acadus.ai.http.'))
          continue;
        if (SETTING_KEYS.some((k) => key.startsWith(`${k}.`))) continue;
        unknown.push(`${file}: ${key}`);
      }
    }
    expect(unknown).toEqual([]);
  });

  it('names only commands that exist when it writes "Acadus: <title>" in bold or code, with the title as contributed', async () => {
    // Case and the trailing ellipsis count: the title is what the Command Palette shows.
    const normal = (title: string) => title.replace(/\s+/g, ' ').trim();
    const manifest = JSON.parse(
      await readFile(path.join(repoRoot, 'packages', 'extension', 'package.json'), 'utf8'),
    ) as { contributes: { commands: { title: string }[] } };
    const titles = [
      ...COMMANDS.map((c) => c.title),
      ...manifest.contributes.commands.map((c) => c.title),
    ].map((title) => normal(`Acadus: ${title}`));
    // Text that Acadus shows and that is not a command: status bar texts and a diagnostic prefix.
    const notCommands = [
      /^Acadus: N (stale|runs?)$/,
      /^Acadus: value from a superseded/,
      /^Acadus:$/,
      /^Acadus: …$/,
    ];
    const unknown: string[] = [];
    for (const [file, text] of all) {
      for (const [, raw] of text.matchAll(/(?:\*\*|`)(Acadus:[^*`]*?)(?:\*\*|`)/g)) {
        if (!raw) continue;
        const title = normal(raw);
        if (notCommands.some((pattern) => pattern.test(title))) continue;
        // `Acadus: Experiments: ...` names a family of commands.
        if (/\.\.\.$/.test(title) && titles.some((t) => t.startsWith(title.slice(0, -3).trim())))
          continue;
        if (!titles.includes(title)) unknown.push(`${file}: ${raw.replace(/\s+/g, ' ')}`);
      }
    }
    expect(unknown).toEqual([]);
  });

  it('keeps every verify marker in the form "verify: E<n>"', () => {
    const bad: string[] = [];
    for (const [file, text] of all) {
      for (const [, body] of text.matchAll(/<!--\s*verify:([^>]*?)-->/g)) {
        if (!/^\s*E[1-7]\s*$/.test(body ?? '')) bad.push(`${file}: ${body}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('the documentation site', () => {
  it('lists every page of docs/user and every page a help topic opens in site/build.py', async () => {
    const script = await readFile(path.join(repoRoot, 'site', 'build.py'), 'utf8');
    const listed = new Set(
      [...script.matchAll(/"(?:docs\/user\/[a-z-]+\.md|README\.md)"/g)].map((m) =>
        m[0].slice(1, -1),
      ),
    );
    for (const file of all.keys()) {
      const source = file === 'README.md' ? file : `docs/user/${file}`;
      expect(listed.has(source), `${source} is in site/build.py`).toBe(true);
    }
    const slugs = new Set(
      [...script.matchAll(/\("([a-z-]+)", "(?:docs\/user\/[a-z-]+\.md|README\.md)"/g)].map(
        (m) => m[1],
      ),
    );
    for (const page of Object.values(HELP_TOPICS)) {
      expect(slugs.has(page.replace(/\.html$/, '')), `${page} is built`).toBe(true);
    }
  });
});
