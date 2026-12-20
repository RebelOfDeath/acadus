// npm runs this before `npm pack` and `npm publish`: builds the bundle and copies the repository's LICENSE
// into the package folder, because the archive only holds files of this folder.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const packageDir = process.cwd();
const build = spawnSync('node', ['esbuild.mjs', '--production'], {
  cwd: packageDir,
  stdio: 'inherit',
});
if (build.status !== 0) process.exit(build.status ?? 1);

// vscode/packages/cli -> repository root, or the vscode folder in the old layout.
for (const candidate of [
  path.resolve(packageDir, '..', '..', '..'),
  path.resolve(packageDir, '..', '..'),
]) {
  const license = path.join(candidate, 'LICENSE');
  if (existsSync(license)) {
    copyFileSync(license, path.join(packageDir, 'LICENSE'));
    break;
  }
}
