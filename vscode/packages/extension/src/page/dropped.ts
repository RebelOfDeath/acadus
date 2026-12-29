/** What a URI dropped onto a diagram may name. A URI from a page is untrusted. No `vscode` import. */
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type DroppedFile = { ok: true; name: string; file: string } | { ok: false; reason: string };

const IMAGE_FILE = /\.(png|jpe?g|pdf|svg)$/i;

const inside = (folder: string, file: string): boolean => {
  const relative = path.relative(folder, file);
  return relative !== '' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

/** The path as a `file:` URI names it, with `.` and `..` resolved, also when they are percent encoded. */
function pathOf(text: string, remote: boolean): string | undefined {
  try {
    let url = new URL(text);
    // In a remote window the Explorer names the files of the remote machine with this scheme.
    if (remote && url.protocol === 'vscode-remote:') url = new URL(`file://${url.pathname}`);
    if (url.protocol !== 'file:') return undefined;
    return path.normalize(fileURLToPath(url));
  } catch {
    return undefined;
  }
}

/**
 * The image that `text` names, when it is a file inside one of `folders`, both as written and after following
 * every symbolic link. `file` is the real path, the one to read.
 */
export async function resolveDropped(
  text: string,
  folders: readonly string[],
  remote = false,
): Promise<DroppedFile> {
  const written = pathOf(text, remote);
  if (written === undefined || written.includes('\0'))
    return { ok: false, reason: 'What was dropped is not a file of this window.' };
  const name = path.basename(written);
  if (!IMAGE_FILE.test(name))
    return { ok: false, reason: `${name} is not a PNG, JPG, PDF or SVG file.` };
  const outside = {
    ok: false,
    reason: `${name} is outside the folders of this window. Add it with the image button.`,
  } as const;
  if (!folders.some((folder) => inside(folder, written))) return outside;
  try {
    const file = await realpath(written);
    const real = await Promise.all(folders.map((folder) => realpath(folder).catch(() => folder)));
    return real.some((folder) => inside(folder, file)) ? { ok: true, name, file } : outside;
  } catch {
    return { ok: false, reason: `${name} could not be found.` };
  }
}
