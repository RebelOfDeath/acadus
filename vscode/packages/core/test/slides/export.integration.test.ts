import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { SlideExportServiceKey } from '../../src';
import { useTempProjects } from '../../src/testing/vitest';
import { poppler, realWorkspace, tex } from './setup';

const temp = useTempProjects();

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const DECK = String.raw`\documentclass[aspectratio=169]{beamer}
\usetheme{Madrid}
\usepackage[absolute,overlay]{textpos}
\usepackage{acadus}
\title{On slides}
\author{A. Person}
\begin{document}
\begin{frame}\titlepage\end{frame}
\begin{frame}{Results}
  \begin{itemize}
    \item Accuracy \acadusvalue{acc}
    \item<2-> Second & % a tab that TeX refuses only when it is typeset
  \end{itemize}
  \begin{textblock*}{3cm}(10cm,3cm)
    \includegraphics[width=3cm]{dot}
  \end{textblock*}
\end{frame}
\end{document}
`;
const GOOD = DECK.replace(' & % a tab that TeX refuses only when it is typeset', '');

/** The files of a ZIP archive. */
function unzip(data: Uint8Array): Map<string, Buffer> {
  const zip = Buffer.from(data);
  const files = new Map<string, Buffer>();
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  let at = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const [packed, name] = [zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28)];
    const local = zip.readUInt32LE(at + 42);
    const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(from, from + packed);
    files.set(
      zip.toString('utf8', at + 46, at + 46 + name),
      zip.readUInt16LE(at + 10) === 0 ? body : inflateRawSync(body),
    );
    at += 46 + name + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return files;
}

const pagesOf = (pdf: Uint8Array): number =>
  Number(
    /\/Type\s*\/Pages[^>]*\/Count (\d+)|\/Count (\d+)/
      .exec(Buffer.from(pdf).toString('latin1'))
      ?.slice(1)
      .find(Boolean),
  );

async function setup(source = GOOD) {
  const made = await realWorkspace(temp, {
    'slides/talk.tex': source,
    'slides/dot.png': PNG,
    'acadus-values.tex': '\\expandafter\\def\\csname acadus@acc\\endcsname{91.2\\%}\n',
  });
  return {
    ...made,
    file: made.project.resolve('slides/talk.tex'),
    service: made.workspace.get(SlideExportServiceKey),
  };
}

describe.skipIf(!tex || !poppler)('exporting a deck', () => {
  it('writes an editable PowerPoint file with values and images', async () => {
    const { file, service } = await setup();
    const result = await service.exportPptx({ file }, 'editable');
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.report.slides).toBe(2);
    const files = unzip(result.data);
    const slide = files.get('ppt/slides/slide2.xml')!.toString('utf8');
    expect(slide).toContain('Results');
    expect(slide).toContain('91.2%');
    expect([...files.values()].some((data) => data.equals(PNG))).toBe(true);
  }, 60_000);

  it('writes one picture for each step', async () => {
    const { file, service } = await setup();
    const result = await service.exportPptx({ file }, 'pictures');
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.report.slides).toBe(3);
  }, 60_000);

  it('writes a PDF with all steps, or one page for each slide', async () => {
    const { file, service } = await setup(
      GOOD.replace('\\documentclass', '\\pdfobjcompresslevel=0\\documentclass'),
    );
    const all = await service.exportPdf({ file });
    const handout = await service.exportPdf({ file }, { handout: true });
    if (!all.ok || !handout.ok) throw new Error(JSON.stringify([all, handout]));
    expect([pagesOf(all.data), pagesOf(handout.data)]).toEqual([3, 2]);
  }, 60_000);

  it('answers with the line of an error, and without slides says so', async () => {
    const { file, service } = await setup();
    const broken = await service.exportPptx({ file, source: DECK }, 'editable');
    expect(broken).toMatchObject({ ok: false, kind: 'failed' });
    expect(!broken.ok && broken.problems[0]!.line).toBeGreaterThan(8);
    const empty = await service.exportPptx({ file, source: 'Only words.' }, 'editable');
    expect(empty).toMatchObject({
      ok: false,
      problems: [{ message: 'There is no slide in this document.' }],
    });
  }, 60_000);
});
