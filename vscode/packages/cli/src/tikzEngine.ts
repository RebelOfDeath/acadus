import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { ToolHandler, ToolHandlers } from '@acadus/core';

/** The diagram engine is a package of its own, which the person installs or not. */
export const TIKZ_PACKAGE = '@acadus-io/tikz';

const INSTALL = `npm install -g @acadus-io/cli ${TIKZ_PACKAGE}`;
const UPDATE = `npm install -g @acadus-io/cli@latest ${TIKZ_PACKAGE}@latest`;

declare const __ACADUS_CLI_VERSION__: string | undefined;

/** The version of this CLI, or undefined when it runs from source. */
const OWN_VERSION = typeof __ACADUS_CLI_VERSION__ === 'string' ? __ACADUS_CLI_VERSION__ : undefined;

export type TikzEngineState =
  { available: true; file: string; version: string | null } | { available: false; reason: string };

function manifest(file: string): { name?: string; version?: string } | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as { name?: string; version?: string };
  } catch {
    return undefined;
  }
}

const minor = (version: string): string => version.split('.').slice(0, 2).join('.');

/**
 * Looks for the engine from the folder of the CLI: the build of this repository when the CLI runs from a
 * checkout, else the installed {@link TIKZ_PACKAGE} as Node resolves it, which covers a global install, a
 * project install and two `npx -p` packages. Nothing is installed or downloaded.
 */
export function findTikzEngine(
  from: string,
  version: string | undefined = OWN_VERSION,
): TikzEngineState {
  const workspace = path.join(from, '..', '..', 'tikz-engine');
  if (manifest(path.join(workspace, 'package.json'))?.name === '@acadus/tikz-engine') {
    const file = path.join(workspace, 'dist', 'engine.mjs');
    return existsSync(file)
      ? { available: true, file, version: null }
      : {
          available: false,
          reason:
            'The diagram engine of this checkout is not built: run `npm run build -w packages/tikz-engine`.',
        };
  }
  let found: string;
  try {
    found = createRequire(path.join(from, 'acadus.cjs')).resolve(`${TIKZ_PACKAGE}/package.json`);
  } catch {
    return {
      available: false,
      reason: `Diagram editing needs the package ${TIKZ_PACKAGE}, which is not installed: run \`${INSTALL}\`.`,
    };
  }
  const installed = manifest(found)?.version ?? 'unknown';
  if (version !== undefined && minor(installed) !== minor(version)) {
    return {
      available: false,
      reason: `${TIKZ_PACKAGE} ${installed} does not fit acadus ${version}: update both with \`${UPDATE}\`.`,
    };
  }
  return {
    available: true,
    file: path.join(path.dirname(found), 'engine.mjs'),
    version: installed,
  };
}

export const isTikzTool = (name: string): boolean => name.startsWith('acadus_tikz_');

/** The environment check also says whether diagrams can be edited. */
export function withTikzState(handlers: ToolHandlers, engine: TikzEngineState): ToolHandlers {
  const check = handlers['acadus_check_environment'];
  if (check === undefined) return handlers;
  const wrapped: ToolHandler = async (context, args) => ({
    ...((await check(context, args)) as Record<string, unknown>),
    diagramEditing: engine.available
      ? {
          ok: true,
          detail: engine.version === null ? engine.file : `${TIKZ_PACKAGE} ${engine.version}`,
        }
      : { ok: false, detail: engine.reason },
  });
  return { ...handlers, acadus_check_environment: wrapped };
}
