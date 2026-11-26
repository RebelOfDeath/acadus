import { describe, expect, it } from 'vitest';
import { registerReferencesServices } from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import { BIB_CONFLICTS_KEY, BibConflictContext } from '../../../src/references/bibConflicts';

const entry = '@article{smith2020study,\n  title = {A Study of Things}\n}';
const tracked = JSON.stringify([
  { zoteroKey: 'ABCD1234', citeKey: 'smith2020study', lastSyncedEntryText: entry },
]);

function fakeKeys() {
  const values: boolean[] = [];
  return {
    values,
    set: async (key: string, value: unknown) => {
      expect(key).toBe(BIB_CONFLICTS_KEY);
      values.push(value as boolean);
    },
    get last() {
      return values.at(-1);
    },
  };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

describe('BibConflictContext', () => {
  it('follows the conflicts of a folder as the .bib file changes', async () => {
    const { workspace, platform } = createTestWorkspace({
      root: '/project',
      registrations: [registerReferencesServices],
      files: {
        '/project/paper/references.bib': `${entry}\n`,
        '/project/.acadus/zotero-references.json': tracked,
      },
    });
    const keys = fakeKeys();
    const context = new BibConflictContext(keys);
    context.attach(workspace);
    await settle();
    expect(keys.last).toBe(false);

    // A hand edit of the entry is a conflict.
    platform.fs.setFile(
      '/project/paper/references.bib',
      '@article{smith2020study,\n  title = {Edited}\n}\n',
    );
    platform.events.emit('filesChanged', { paths: ['paper/references.bib'] });
    await settle();
    expect(keys.last).toBe(true);

    // Resolving it, which writes the entry back, clears the key.
    platform.fs.setFile('/project/paper/references.bib', `${entry}\n`);
    platform.events.emit('filesChanged', { paths: ['paper/references.bib'] });
    await settle();
    expect(keys.last).toBe(false);

    // A deleted entry is a conflict too, found through the list of tracked references.
    platform.fs.setFile('/project/paper/references.bib', '');
    platform.events.emit('filesChanged', { paths: ['.acadus/zotero-references.json'] });
    await settle();
    expect(keys.last).toBe(true);
    context.dispose();
  });

  it('ignores changes to other files and runs no check for them', async () => {
    const { workspace, platform } = createTestWorkspace({ root: '/project' });
    let checks = 0;
    const keys = fakeKeys();
    const context = new BibConflictContext(keys, async () => {
      checks += 1;
      return false;
    });
    context.attach(workspace);
    await settle();
    expect(checks).toBe(1);
    platform.events.emit('filesChanged', { paths: ['main.tex', 'paper/refs.bib'] });
    await settle();
    expect(checks).toBe(2);
  });

  it('is true while any folder has a conflict, and stops counting a folder that is detached', async () => {
    const a = createTestWorkspace({ root: '/a' }).workspace;
    const b = createTestWorkspace({ root: '/b' }).workspace;
    const conflicted = new Set(['/b']);
    const keys = fakeKeys();
    const context = new BibConflictContext(keys, async (w) => conflicted.has(w.root));
    context.attach(a);
    const attachedB = context.attach(b);
    await settle();
    expect(keys.last).toBe(true);
    attachedB.dispose();
    await settle();
    expect(keys.last).toBe(false);
  });

  it('keeps the value when a check fails', async () => {
    const { workspace, platform } = createTestWorkspace({ root: '/project' });
    let fail = false;
    const keys = fakeKeys();
    const context = new BibConflictContext(keys, async () => {
      if (fail) throw new Error('unreadable');
      return true;
    });
    context.attach(workspace);
    await settle();
    expect(keys.last).toBe(true);
    fail = true;
    platform.events.emit('filesChanged', { paths: ['paper/references.bib'] });
    await settle();
    expect(keys.last).toBe(true);
  });
});
