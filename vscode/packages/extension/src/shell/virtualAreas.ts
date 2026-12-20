import type { Area } from './areas';

/**
 * The types of the module `virtual:acadus-areas`. The build (esbuild) and the tests (vitest) replace it
 * with a module generated from the files of `src/areas/` (`scripts/areas-module.mjs`); `tsconfig.json`
 * maps the name here so the compiler and the linter know its shape. Nothing imports this file at run time.
 */
/** Every `area` exported by a file of `src/areas/`, in file name order. */
export declare const areas: readonly Area[];
/** The file names of those areas, in the same order. */
export declare const areaFiles: readonly string[];
