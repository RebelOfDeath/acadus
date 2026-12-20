import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  OverleafSyncService,
  OverleafSyncServiceKey,
  registerOverleafServices,
} from '@acadus/core';
import { useTempProjects } from '../../../core/src/testing/vitest';
import { createRealWorkspace, FakeOverleafRemote } from '../../../core/test/helpers/c7Workspace';
import { ReviewSession } from '../../src/review/session';

vi.setConfig({ testTimeout: 30_000 });
const projects = useTempProjects();

// Audit B (rwol), OVL-16: a binary file that changed on both sides is read as text for the review. The review
// lists it and "never changes" it, but its result was the lossy text. A binary conflict is now left out of the text review.
describe('OVL-16: a conflicting binary file goes through the review unchanged', () => {
  it('keeps the local bytes of a binary conflict when the user accepts nothing', async () => {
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
    const v1 = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x01]);
    const remoteV2 = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xfd, 0xfc, 0x02]);
    const localV2 = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xfb, 0xfa, 0x03]);
    await remote.commit({ 'fig.png': v1 });
    expect((await sync.pull()).success).toBe(true);
    await remote.commit({ 'fig.png': remoteV2 });
    await mkdir(path.join(project.dir, 'paper'), { recursive: true });
    await writeFile(path.join(project.dir, 'paper', 'fig.png'), localV2);
    const pulled = await sync.pull();
    expect(pulled.conflicts.map((c) => c.path)).toEqual(['fig.png']);
    const result = new ReviewSession(OverleafSyncService.conflictReview(pulled.conflicts)).result();
    await sync.applyConflictResolutions(new Map(result.files.map((f) => [f.path, f.content])));
    const bytes = await readFile(path.join(project.dir, 'paper', 'fig.png'));
    expect([...bytes]).toEqual([...localV2]);
    void workspace;
  });
});
