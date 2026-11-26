// The module `virtual:acadus-areas`: one import of each area file in packages/extension/src/areas/, in file
// name order. An area file exports `area` (features and command handlers of one part of the extension), so
// adding an area is adding a file and no shared list changes. Used by the esbuild build and by vitest.
import { readdirSync } from 'node:fs';
import path from 'node:path';

export const AREAS_MODULE_ID = 'virtual:acadus-areas';

/** The source of the virtual module for the `areas` folder. */
export function areasModuleSource(areasDir) {
  const files = readdirSync(areasDir)
    .filter((name) => name.endsWith('.ts') && !name.startsWith('_') && !name.endsWith('.d.ts'))
    .sort();
  const imports = files.map(
    (file, index) =>
      `import { area as area${index} } from ${JSON.stringify(path.join(areasDir, file))};`,
  );
  const list = files.map((_, index) => `area${index}`).join(', ');
  return `${imports.join('\n')}\nexport const areas = [${list}];\nexport const areaFiles = ${JSON.stringify(files)};\n`;
}

/** An esbuild plugin that serves the virtual module. */
export function areasEsbuildPlugin(areasDir) {
  return {
    name: 'acadus-areas',
    setup(build) {
      build.onResolve({ filter: /^virtual:acadus-areas$/ }, () => ({
        path: AREAS_MODULE_ID,
        namespace: 'acadus-areas',
      }));
      build.onLoad({ filter: /.*/, namespace: 'acadus-areas' }, () => ({
        contents: areasModuleSource(areasDir),
        loader: 'ts',
        resolveDir: areasDir,
      }));
    },
  };
}

/** A vite plugin that serves the virtual module to vitest. */
export function areasVitePlugin(areasDir) {
  const resolved = `\0${AREAS_MODULE_ID}`;
  return {
    name: 'acadus-areas',
    resolveId: (id) => (id === AREAS_MODULE_ID ? resolved : undefined),
    load: (id) => (id === resolved ? areasModuleSource(areasDir) : undefined),
  };
}
