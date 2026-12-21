import path from 'node:path';
import type { FileSystem } from '@acadus/core';

/**
 * Root document resolution for the viewer until C3's `LaTeXProjectService` replaces it: the `% !TEX root`
 * comment, a file that holds `\documentclass`, then a scan of the `.tex` files next to it and in the parent
 * folder for one that includes it.
 */

const MAGIC_ROOT = /^\s*%\s*!\s*TEX\s+root\s*=\s*(.+?)\s*$/im;

export async function resolveRoot(
  fs: FileSystem,
  texPath: string,
  text?: string,
  configuredRoot?: string,
): Promise<string | undefined> {
  const source = text ?? (await fs.readText(texPath).catch(() => undefined));
  if (source !== undefined) {
    const m = MAGIC_ROOT.exec(source.slice(0, 4096));
    if (m?.[1]) {
      const candidate = path.resolve(path.dirname(texPath), m[1].trim());
      if (await isFile(fs, candidate)) return candidate;
    }
    if (hasDocumentClass(source)) return texPath;
  }
  const dir = path.dirname(texPath);
  const stem = path.basename(texPath, '.tex');
  for (const d of [dir, path.dirname(dir)]) {
    const entries = await fs.readDir(d).catch(() => []);
    for (const name of entries
      .map((e) => e.name)
      .filter((n) => n.endsWith('.tex'))
      .sort()) {
      const full = path.join(d, name);
      if (full === texPath) continue;
      const body = await fs.readText(full).catch(() => undefined);
      if (body === undefined || !hasDocumentClass(body)) continue;
      const rel = path
        .relative(d, texPath)
        .split(path.sep)
        .join('/')
        .replace(/\.tex$/, '');
      const re = new RegExp(
        `\\\\(?:input|include|subfile)\\s*\\{\\s*(?:\\./)?(?:${escapeRe(rel)}|${escapeRe(stem)})(?:\\.tex)?\\s*\\}`,
      );
      if (re.test(stripComments(body))) return full;
    }
  }
  if (configuredRoot && (await isFile(fs, configuredRoot))) return configuredRoot;
  return undefined;
}

/** `\documentclass` outside a comment. */
export function hasDocumentClass(source: string): boolean {
  return /\\documentclass\b/.test(stripComments(source));
}

/**
 * The root document to preview when no `.tex` editor is open: among the files that declare a
 * `\documentclass`, one named `main.tex` first, then the one closest to the folder root, then by name.
 */
export function pickRootDocument(
  files: readonly { path: string; text: string }[],
): string | undefined {
  const roots = files.filter((file) => hasDocumentClass(file.text)).map((file) => file.path);
  const depth = (file: string) => file.split(/[\\/]/).length;
  const isMain = (file: string) => /(^|[\\/])main\.tex$/i.test(file);
  roots.sort(
    (a, b) => Number(isMain(b)) - Number(isMain(a)) || depth(a) - depth(b) || a.localeCompare(b),
  );
  return roots[0];
}

/** Removes `%` comments (not `\%`) so a commented-out `\input` or `\documentclass` is not seen. */
export function stripComments(source: string): string {
  return source.replace(/(^|[^\\])%.*$/gm, '$1');
}

/**
 * Files the root pulls in with `\input`, `\include` and `\subfile`, recursively, relative to the root's
 * folder, in order of first appearance. Missing files are skipped. The root comes first.
 */
export async function includeClosure(fs: FileSystem, root: string): Promise<string[]> {
  const seen = new Set<string>();
  const order: string[] = [];
  const visit = async (file: string, depth: number): Promise<void> => {
    if (seen.has(file) || depth > 20) return;
    seen.add(file);
    const text = await fs.readText(file).catch(() => undefined);
    if (text === undefined) return;
    order.push(file);
    const re = /\\(?:input|include|subfile)\s*\{([^}]+)\}/g;
    const stripped = stripComments(text);
    for (let m = re.exec(stripped); m !== null; m = re.exec(stripped)) {
      const name = (m[1] ?? '').trim();
      if (name.length === 0) continue;
      const withExt = /\.[A-Za-z0-9]+$/.test(name) ? name : `${name}.tex`;
      const target = path.resolve(path.dirname(root), withExt);
      await visit(target, depth + 1);
    }
  };
  await visit(root, 0);
  return order;
}

async function isFile(fs: FileSystem, p: string): Promise<boolean> {
  return (await fs.stat(p).catch(() => undefined))?.type === 'file';
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
