import path from 'node:path';
import type { Box, RasterLayer, Rasterize } from '@acadus/slides';
import {
  type AcadusWorkspace,
  type CancellationToken,
  NEVER_CANCELLED,
  processSucceeded,
} from '../contracts';
import { TexCancelled } from '../latex/TexRun';

const TIME_LIMIT_MS = 60_000;
const MAX_AT_ONCE = 4;
const CM_PER_INCH = 2.54;

interface PageRequest {
  /** From 0. */
  page: number;
  /** The whole page when absent. cm, from the top left. */
  box?: Box;
  dpi: number;
}

/** Draws pages of one PDF file on disk to PNG. */
async function draw(
  workspace: AcadusWorkspace,
  pdf: string,
  dir: string,
  name: string,
  request: PageRequest,
  size: { widthCm: number; heightCm: number } | undefined,
  token: CancellationToken,
): Promise<Uint8Array> {
  const { fs, process: runner } = workspace.platform;
  const out = path.join(dir, `${name}.png`);
  const page = String(request.page + 1);
  const px = (cm: number): number => Math.round((cm / CM_PER_INCH) * request.dpi);
  const { box } = request;
  const crop = box && {
    x: px(box.x),
    y: px(box.y),
    width: Math.max(1, px(box.x + box.width) - px(box.x)),
    height: Math.max(1, px(box.y + box.height) - px(box.y)),
  };
  const commands: string[][] = [
    [
      'pdftocairo',
      '-png',
      '-transp',
      '-singlefile',
      ...['-r', String(request.dpi), '-f', page, '-l', page],
      ...(crop
        ? ['-x', crop.x, '-y', crop.y, '-W', crop.width, '-H', crop.height].map(String)
        : []),
      pdf,
      out.replace(/\.png$/, ''),
    ],
  ];
  if (!crop || size) {
    const points = (cm: number): number => (cm / CM_PER_INCH) * 72;
    commands.push([
      'gs',
      ...['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=pngalpha'],
      ...['-dTextAlphaBits=4', '-dGraphicsAlphaBits=4', `-r${request.dpi}`],
      ...[`-dFirstPage=${page}`, `-dLastPage=${page}`, `-sOutputFile=${out}`],
      ...(crop && box && size
        ? [
            `-g${crop.width}x${crop.height}`,
            '-dFIXEDMEDIA',
            '-c',
            `<</Install {${(-points(box.x)).toFixed(3)} ${(-points(size.heightCm - box.y - box.height)).toFixed(3)} translate}>> setpagedevice`,
            '-f',
          ]
        : []),
      pdf,
    ]);
  }
  for (const argv of commands) {
    const result = await runner.run({ argv, cwd: dir, timeoutMs: TIME_LIMIT_MS, token });
    if (result.cancelled) throw new TexCancelled();
    if (!processSucceeded(result)) continue;
    const data = await fs.readFile(out).catch(() => undefined);
    await fs.remove(out, { force: true });
    if (data) return data;
  }
  throw new Error(
    'Drawing a slide as a picture needs pdftocairo (part of poppler) or Ghostscript.',
  );
}

/** Draws one page, `widthPx` wide for a page of the usual 16 cm, or at a resolution. */
export async function rasterizePage(
  workspace: AcadusWorkspace,
  pdf: Uint8Array,
  request: { page: number; box?: Box } & ({ dpi: number } | { widthPx: number; widthCm?: number }),
  token: CancellationToken = NEVER_CANCELLED,
): Promise<Uint8Array> {
  const { fs } = workspace.platform;
  const dir = await fs.makeTempDir('acadus-slides-png-');
  try {
    const file = path.join(dir, 'slides.pdf');
    await fs.writeFile(file, pdf);
    const dpi =
      'dpi' in request ? request.dpi : (request.widthPx * CM_PER_INCH) / (request.widthCm ?? 16);
    const { page, box } = request;
    return await draw(
      workspace,
      file,
      dir,
      'page',
      { page, dpi, ...(box ? { box } : {}) },
      undefined,
      token,
    );
  } finally {
    await fs.remove(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * The rasterizer of an export, from the PDF of each layer. A layer is asked for when a picture first needs it.
 * `dispose` removes the copies on disk.
 */
export function createRasterizer(
  workspace: AcadusWorkspace,
  layer: (name: RasterLayer) => Promise<Uint8Array>,
  size: { widthCm: number; heightCm: number },
  token: CancellationToken = NEVER_CANCELLED,
): { rasterize: Rasterize; dispose(): Promise<void> } {
  const { fs } = workspace.platform;
  let folder: Promise<string> | undefined;
  const files = new Map<RasterLayer, Promise<string>>();
  let running = 0;
  let count = 0;
  const waiting: (() => void)[] = [];

  const fileOf = (name: RasterLayer): Promise<string> => {
    let file = files.get(name);
    if (!file) {
      file = (async () => {
        const data = await layer(name);
        const target = path.join(
          await (folder ??= fs.makeTempDir('acadus-slides-png-')),
          `${name}.pdf`,
        );
        await fs.writeFile(target, data);
        return target;
      })();
      files.set(name, file);
    }
    return file;
  };

  return {
    async rasterize(request) {
      const file = await fileOf(request.layer);
      if (running >= MAX_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
      else running++;
      try {
        return await draw(workspace, file, path.dirname(file), `p${count++}`, request, size, token);
      } finally {
        const next = waiting.shift();
        if (next) next();
        else running--;
      }
    },
    async dispose() {
      await Promise.allSettled(files.values());
      if (folder)
        await fs.remove(await folder, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}
