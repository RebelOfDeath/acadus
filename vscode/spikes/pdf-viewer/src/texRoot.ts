import { promises as fs } from 'node:fs';
import * as path from 'node:path';

/**
 * Minimal root-document and PDF resolution for the spike. The real port is the C3 workstream
 * (LaTeXProjectService.resolveRootFor); this covers the magic comment, a file that is its own root,
 * and an `\input`/`\include` closure scan of the same directory.
 */

const MAGIC_ROOT = /^\s*%\s*!\s*TEX\s+root\s*=\s*(.+?)\s*$/im;

export async function resolveRoot(texPath: string, text?: string): Promise<string | null> {
  const source = text ?? (await readSafe(texPath));
  if (source !== null) {
    const m = MAGIC_ROOT.exec(source.slice(0, 4096));
    if (m?.[1]) {
      const candidate = path.resolve(path.dirname(texPath), m[1].trim());
      if (await exists(candidate)) return candidate;
    }
    if (/\\documentclass\b/.test(source)) return texPath;
  }
  const dir = path.dirname(texPath);
  const stem = path.basename(texPath, '.tex');
  for (const d of [dir, path.dirname(dir)]) {
    let entries: string[] = [];
    try {
      entries = await fs.readdir(d);
    } catch {
      continue;
    }
    for (const name of entries.filter((n) => n.endsWith('.tex')).sort()) {
      const full = path.join(d, name);
      if (full === texPath) continue;
      const body = await readSafe(full);
      if (body === null || !/\\documentclass\b/.test(body)) continue;
      const rel = path.relative(d, texPath).split(path.sep).join('/').replace(/\.tex$/, '');
      const re = new RegExp(`\\\\(?:input|include)\\s*\\{\\s*(?:\\./)?(?:${escapeRe(rel)}|${escapeRe(stem)})(?:\\.tex)?\\s*\\}`);
      if (re.test(body)) return full;
    }
  }
  return null;
}

export function pdfFor(root: string): string {
  return path.join(path.dirname(root), path.basename(root).replace(/\.tex$/i, '') + '.pdf');
}

async function readSafe(p: string): Promise<string | null> {
  try {
    return await fs.readFile(p, 'utf8');
  } catch {
    return null;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when the file ends with a complete PDF trailer, so a writer is no longer mid-file. */
export async function pdfLooksComplete(file: string): Promise<boolean> {
  let fh;
  try {
    fh = await fs.open(file, 'r');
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
