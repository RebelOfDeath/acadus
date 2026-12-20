import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pdfLooksComplete, waitUntilSettled } from '../../../src/pdf/pdfFile';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'acadus pdf é '));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const complete = `%PDF-1.5\n${'x'.repeat(200)}\ntrailer\n%%EOF\n`;
const partial = `%PDF-1.5\n${'x'.repeat(200)}\n`;

describe('pdfLooksComplete', () => {
  it('needs the %%EOF marker in the last kilobyte', async () => {
    await writeFile(path.join(dir, 'a.pdf'), complete);
    await writeFile(path.join(dir, 'b.pdf'), partial);
    await writeFile(path.join(dir, 'c.pdf'), '%%EOF');
    await writeFile(path.join(dir, 'd.pdf'), complete + ' '.repeat(2000));
    expect(await pdfLooksComplete(path.join(dir, 'a.pdf'))).toBe(true);
    expect(await pdfLooksComplete(path.join(dir, 'b.pdf'))).toBe(false);
    expect(await pdfLooksComplete(path.join(dir, 'c.pdf'))).toBe(false);
    expect(await pdfLooksComplete(path.join(dir, 'd.pdf'))).toBe(false);
    expect(await pdfLooksComplete(path.join(dir, 'missing.pdf'))).toBe(false);
  });
});

describe('waitUntilSettled', () => {
  it('answers at once for a complete file that has been idle', async () => {
    const f = path.join(dir, 'a.pdf');
    await writeFile(f, complete);
    const old = new Date(Date.now() - 10_000);
    await utimes(f, old, old);
    const r = await waitUntilSettled(f, {
      sleep: () => Promise.reject(new Error('should not wait')),
    });
    expect(r.kind).toBe('ready');
  });

  it('waits for a file that is being written and answers when it is complete and stable', async () => {
    const f = path.join(dir, 'a.pdf');
    await writeFile(f, partial);
    let step = 0;
    const r = await waitUntilSettled(f, {
      sleep: async () => {
        step++;
        if (step === 2) await writeFile(f, complete);
      },
    });
    expect(r.kind).toBe('ready');
    expect(step).toBeGreaterThanOrEqual(2);
  });

  it('says missing for a file that does not exist, also when it vanishes while waiting', async () => {
    expect(await waitUntilSettled(path.join(dir, 'none.pdf'))).toEqual({ kind: 'missing' });
    const f = path.join(dir, 'a.pdf');
    await writeFile(f, partial);
    const r = await waitUntilSettled(f, { sleep: () => rm(f) });
    expect(r).toEqual({ kind: 'missing' });
  });

  it('gives up on a file that never gets a trailer', async () => {
    const f = path.join(dir, 'a.pdf');
    await writeFile(f, partial);
    const r = await waitUntilSettled(f, { attempts: 4, sleep: async () => undefined });
    expect(r).toEqual({ kind: 'unsettled' });
  });
});
