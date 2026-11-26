import type { FileSystem } from '../contracts';
import { extensionOf, resolveRelative } from './paths';

const SUPPORTED_EXTENSIONS: readonly string[] = [
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'eps',
  'pgf',
  'svg',
  'tikz',
];
const LATEX_SEARCH_ORDER: readonly string[] = ['pdf', 'png', 'jpg', 'jpeg', 'eps'];
const VECTOR_EXTENSIONS: readonly string[] = ['pdf', 'eps', 'pgf', 'svg', 'tikz'];
const RASTER_EXTENSIONS: readonly string[] = ['png', 'jpg', 'jpeg'];

async function isFile(fs: FileSystem, absolute: string | undefined): Promise<boolean> {
  if (absolute === undefined) return false;
  return (await fs.stat(absolute).catch(() => undefined))?.type === 'file';
}

/** Figure paths from `\includegraphics`. Kotlin: `LaTeXFigureResolver`. */
export const LaTeXFigureResolver = {
  SUPPORTED_EXTENSIONS,

  /**
   * The file `rawPath` names, read from `baseDir`: the exact path when it is a file, else (when the path has
   * no supported extension) the first existing `<path>.pdf`, `.png`, `.jpg`, `.jpeg` or `.eps`. A path with a
   * supported extension that does not exist resolves to nothing. Returns the absolute path.
   */
  async resolveGraphicsPath(
    fs: FileSystem,
    baseDir: string,
    rawPath: string,
  ): Promise<string | undefined> {
    const direct = resolveRelative(baseDir, rawPath);
    if (await isFile(fs, direct)) return direct;

    if (SUPPORTED_EXTENSIONS.includes(extensionOf(rawPath).toLowerCase())) return undefined;

    for (const ext of LATEX_SEARCH_ORDER) {
      const withExt = resolveRelative(baseDir, `${rawPath}.${ext}`);
      if (await isFile(fs, withExt)) return withExt;
    }
    return undefined;
  },

  isSupportedFigureExtension(file: string): boolean {
    return SUPPORTED_EXTENSIONS.includes(extensionOf(file).toLowerCase());
  },

  isVectorFormat(file: string): boolean {
    return VECTOR_EXTENSIONS.includes(extensionOf(file).toLowerCase());
  },

  isRasterFormat(file: string): boolean {
    return RASTER_EXTENSIONS.includes(extensionOf(file).toLowerCase());
  },
};
