import { mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { useTempProjects } from '@acadus/core/testing/vitest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resolveDropped } from '../../../src/tikz/dropped';

const projects = useTempProjects();

describe.skipIf(process.platform === 'win32')('a URI dropped onto a diagram', () => {
  let root: string;
  let base: string;
  let folder: string;

  beforeEach(async () => {
    root = (await projects.create(undefined, { hostileName: true })).dir;
    folder = path.join(root, 'ws');
    base = pathToFileURL(folder).href;
    await mkdir(path.join(folder, 'img'), { recursive: true });
    await mkdir(path.join(root, 'secret'));
    await writeFile(path.join(folder, 'img', 'a b.png'), 'x');
    await writeFile(path.join(root, 'secret', 'key.png'), 'x');
    await symlink(path.join(root, 'secret', 'key.png'), path.join(folder, 'out.png'));
    await symlink(path.join(root, 'secret'), path.join(folder, 'linked'));
    await symlink(path.join(folder, 'img', 'a b.png'), path.join(folder, 'in.png'));
  });

  const drop = (uri: string) => resolveDropped(uri, [folder]);

  it('takes an image of the folder, also through a link that stays inside', async () => {
    expect(await drop(`${base}/img/a%20b.png`)).toMatchObject({ ok: true, name: 'a b.png' });
    expect(await drop(`${base}/img/../in.png`)).toMatchObject({ ok: true, name: 'in.png' });
  });

  it.each(['../secret/key.png', '%2e%2e/secret/key.png', 'img/%2E%2E/%2e./secret/key.png'])(
    'refuses %s',
    async (relative) => {
      expect(await drop(`${base}/${relative}`)).toMatchObject({
        ok: false,
        reason: expect.stringContaining('outside the folders') as unknown,
      });
    },
  );

  it('refuses an encoded slash', async () => {
    expect(await drop(`${base}/img%2F..%2F..%2Fsecret%2Fkey.png`)).toMatchObject({ ok: false });
  });

  it.each(['out.png', 'linked/key.png'])(
    'refuses the link %s that leaves the folder',
    async (n) => {
      expect(await drop(`${base}/${n}`)).toMatchObject({
        ok: false,
        reason: expect.stringContaining('outside the folders') as unknown,
      });
    },
  );

  it('refuses other schemes, hosts, types and missing files', async () => {
    const image = `${base}/img/a%20b.png`;
    for (const uri of [
      image.replace('file:', 'https:'),
      image.replace('file:', 'untitled:'),
      image.replace('file:', 'vscode-remote:'),
      'data:image/png;base64,AAAA',
      'file://server/share/a.png',
      'img/a.png',
      `${base}/img`,
      `${base}/notes.txt`,
      `${base}/missing.png`,
    ])
      expect(await drop(uri), uri).toMatchObject({ ok: false });
  });

  it('takes the remote scheme only in a remote window', async () => {
    const remote = `vscode-remote://ssh-remote+host${new URL(`${base}/in.png`).pathname}`;
    expect(await resolveDropped(remote, [folder], true)).toMatchObject({ ok: true });
    expect(await resolveDropped(remote, [folder], false)).toMatchObject({ ok: false });
  });
});
