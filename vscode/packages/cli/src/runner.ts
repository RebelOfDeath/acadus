import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';

/** Whether `name` is an executable file in one of the `PATH` folders (and `~/.local/bin`, where pipx and uv put tools). */
export function isOnPath(
  name: string,
  env: Readonly<Record<string, string | undefined>>,
  homeDir: string,
): boolean {
  if (name.includes('/') || name.includes('\\')) return isExecutable(name);
  const windows = process.platform === 'win32';
  const folders = (env['PATH'] ?? env['Path'] ?? '')
    .split(windows ? ';' : ':')
    .filter((folder) => folder !== '');
  folders.push(path.join(homeDir, '.local', 'bin'));
  const suffixes = windows ? ['', ...(env['PATHEXT'] ?? '.EXE;.CMD;.BAT').split(';')] : [''];
  return folders.some((folder) =>
    suffixes.some((suffix) => isExecutable(path.join(folder, name + suffix))),
  );
}

function isExecutable(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The runner a project gets when nothing chooses one: acadus-exp when it is installed, otherwise the
 * built-in local runner. A setting or an environment variable that names a runner still wins, because this
 * only changes the default.
 */
export function defaultRunner(
  env: Readonly<Record<string, string | undefined>>,
  homeDir: string,
  executable = 'acadus-exp',
): 'acadus-exp' | 'built-in' {
  return isOnPath(executable.trim() === '' ? 'acadus-exp' : executable, env, homeDir)
    ? 'acadus-exp'
    : 'built-in';
}
