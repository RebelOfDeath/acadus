import { mkdtemp, open, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createDiskTree } from '../../src/node';

/**
 * Audit B, sub-auditor xc1. XC-33 (VS Code column): "Hashing uses streaming reads in 64 KiB chunks". The disk tree
 * reads a whole file into memory (`fs.readFile`), which Node refuses above 2 GiB, so an input of that size cannot be
 * hashed. The file is sparse (`truncate`), so the test costs no disk space.
 */
const dirs: string[] = [];
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

describe('XC-33 hashing large inputs', () => {
  it.fails(
    'XC-33 an input larger than 2 GiB can be hashed',
    async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), 'auditb-xc1-'));
      dirs.push(dir);
      const handle = await open(path.join(dir, 'big.bin'), 'w');
      await handle.truncate(2200 * 1024 * 1024);
      await handle.close();
      const hash = await createDiskTree(dir).fileHash('big.bin');
      expect(typeof hash).toBe('string');
    },
    120_000,
  );
});
