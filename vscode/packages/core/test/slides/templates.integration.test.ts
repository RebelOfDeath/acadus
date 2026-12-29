import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  createRasterizer,
  plainSource,
  SlideCompileServiceKey,
  SlideTemplateServiceKey,
} from '../../src';
import { useTempProjects } from '../../src/testing/vitest';
import { has, hasTexFile, poppler, realWorkspace, resources, tex } from './setup';

const temp = useTempProjects();

/** A pixel of an RGBA PNG with 8 bits per channel. */
function pixel(png: Uint8Array, x: number, y: number): number[] {
  const file = Buffer.from(png);
  const width = file.readUInt32BE(16);
  expect([file[24], file[25]]).toEqual([8, 6]);
  const parts: Buffer[] = [];
  for (let at = 8; at < file.length; at += 12 + file.readUInt32BE(at)) {
    if (file.toString('latin1', at + 4, at + 8) === 'IDAT')
      parts.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)));
  }
  const data = inflateSync(Buffer.concat(parts));
  const stride = width * 4;
  let above = Buffer.alloc(stride);
  for (let row = 0; ; row++) {
    const start = row * (stride + 1);
    const line = Buffer.from(data.subarray(start + 1, start + 1 + stride));
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? line[i - 4]! : 0;
      const b = above[i]!;
      const c = i >= 4 ? above[i - 4]! : 0;
      const p = a + b - c;
      const near = [a, b, c].sort((m, n) => Math.abs(p - m) - Math.abs(p - n))[0]!;
      const paeth = Math.abs(p - a) === Math.abs(p - near) ? a : near;
      line[i] = line[i]! + ([0, a, b, (a + b) >> 1, paeth][data[start]!] ?? 0);
    }
    if (row === y) return [...line.subarray(x * 4, x * 4 + 4)];
    above = line;
  }
}
const ids = readdirSync(path.join(resources, 'slide-templates'));

describe.skipIf(!tex || !poppler || !hasTexFile('booktabs.sty'))('built-in templates', () => {
  it.each(ids)('%s compiles', async (id) => {
    const { project, workspace } = await realWorkspace(temp, {});
    const templates = workspace.get(SlideTemplateServiceKey);
    const template = await templates.get(id);
    if (template.missing.length > 0) return;
    const file = project.resolve('slides/talk.tex');
    await templates.create(id, file);
    const source = await readFile(file, 'utf8');
    const result = await workspace
      .get(SlideCompileServiceKey)
      .compile({ file, source, marked: plainSource(source), scope: 'deck' });
    expect(result.ok ? [] : result.problems).toEqual([]);
  });

  it('draws a picture of a template that a person adds', async () => {
    const { project, workspace } = await realWorkspace(temp, {
      'a.tex':
        '\\documentclass{beamer}\\begin{document}\\begin{frame}Hi\\end{frame}\\end{document}',
    });
    const templates = workspace.get(SlideTemplateServiceKey);
    const { template } = await templates.add({ from: project.resolve('a.tex'), to: 'personal' });
    const png = await readFile(template.previewFile!);
    expect(png.readUInt32BE(16)).toBeGreaterThan(300);
  });

  it('draws a part of a page the same with either program', async () => {
    const { project, workspace, platform } = await realWorkspace(temp, {});
    const source =
      '\\documentclass[aspectratio=169]{beamer}\\usepackage[absolute,overlay]{textpos}\\begin{document}\\begin{frame}\\begin{textblock*}{2cm}(3cm,4cm)\\textcolor{red}{\\rule{2cm}{1cm}}\\end{textblock*}\\end{frame}\\end{document}';
    const compiled = await workspace.get(SlideCompileServiceKey).compile({
      file: project.resolve('b.tex'),
      source,
      marked: plainSource(source),
      scope: 'deck',
    });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled));
    const box = { x: 3, y: 4, width: 2, height: 1 };
    const sizeOf = (png: Uint8Array): number[] => [
      Buffer.from(png).readUInt32BE(16),
      Buffer.from(png).readUInt32BE(20),
    ];
    const size = { widthCm: 16, heightCm: 9 };
    const draw = async (): Promise<Uint8Array> => {
      const drawing = createRasterizer(workspace, () => Promise.resolve(compiled.pdf), size);
      try {
        return await drawing.rasterize({ layer: 'all', page: 0, box, dpi: 254 });
      } finally {
        await drawing.dispose();
      }
    };
    expect(sizeOf(await draw())).toEqual([200, 100]);
    if (!has('gs')) return;
    const run = platform.process.run.bind(platform.process);
    platform.process.run = (spec) =>
      run(spec.argv[0] === 'pdftocairo' ? { ...spec, argv: ['no-such-program'] } : spec);
    const other = await draw();
    expect(sizeOf(other)).toEqual([200, 100]);
    expect(pixel(other, 100, 50)).toEqual([255, 0, 0, 255]);
    expect(pixel(other, 198, 98)).toEqual([255, 0, 0, 255]);
  });
});
