import { open, stat } from 'node:fs/promises';

/** True when the file ends with a complete PDF trailer, so a writer is no longer in the middle of it. */
export async function pdfLooksComplete(file: string): Promise<boolean> {
  let fh;
  try {
    fh = await open(file, 'r');
    const { size } = await fh.stat();
    if (size < 64) return false;
    const len = Math.min(1024, size);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    return buf.toString('latin1').includes('%%EOF');
  } catch {
    return false;
  } finally {
    await fh?.close();
  }
}

export interface SettleOptions {
  /** A file untouched for this long is not being written, so the stability wait is skipped. */
  idleMs?: number;
  attempts?: number;
  intervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export type Settled =
  { kind: 'ready'; mtimeMs: number } | { kind: 'missing' } | { kind: 'unsettled' };

/**
 * Waits until the PDF's size and modification time stop changing and the trailer is present (latexmk writes the
 * file over some milliseconds), then answers with its modification time. A reload that reads a half-written
 * file would fail or show garbage.
 */
export async function waitUntilSettled(file: string, o: SettleOptions = {}): Promise<Settled> {
  const idleMs = o.idleMs ?? 2000;
  const attempts = o.attempts ?? 40;
  const intervalMs = o.intervalMs ?? 80;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let prev = '';
  for (let i = 0; i < attempts; i++) {
    let s;
    try {
      s = await stat(file);
    } catch {
      return { kind: 'missing' };
    }
    if (now() - s.mtimeMs > idleMs && (await pdfLooksComplete(file)))
      return { kind: 'ready', mtimeMs: s.mtimeMs };
    const sig = `${s.size}:${s.mtimeMs}`;
    if (sig === prev && (await pdfLooksComplete(file)))
      return { kind: 'ready', mtimeMs: s.mtimeMs };
    prev = sig;
    await sleep(intervalMs);
  }
  return { kind: 'unsettled' };
}
