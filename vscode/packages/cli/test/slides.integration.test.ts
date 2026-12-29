import { execFileSync } from 'node:child_process';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { TempProject } from '@acadus/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cli, hasPython, makeHome, type Sandbox, tinyProject } from './helpers';

function hasBeamer(): boolean {
  try {
    execFileSync('kpsewhich', ['beamer.cls'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const TALK = String.raw`\documentclass{beamer}
\usepackage{acadus}
\begin{document}
\begin{frame}{Accuracy}
  We reach \acadusvalue{accuracy}.
\end{frame}
\begin{frame}{Figures}
  \begin{columns}
    \begin{column}{0.5\textwidth}
      % acadus:figure id=curve
      \includegraphics[width=2cm]{../figures/curve.png}
    \end{column}
    \begin{column}{0.5\textwidth}
      \includegraphics[width=2cm]{../figures/other.png}
    \end{column}
  \end{columns}
\end{frame}
\end{document}
`;

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const MANIFEST = `  - id: plot
    script: scripts/plot.py
    inputs: [scripts/plot.py]
    artifacts:
      - id: curve
        kind: figure
        path: figures/curve.png
`;

interface Inspected {
  values?: { id: string; stale?: boolean }[];
  elements: Element[];
}
interface Element {
  kind: string;
  figure?: string;
  stale?: boolean;
  children?: Element[];
}

describe.skipIf(!hasBeamer() || !hasPython())('acadus tool slides_inspect', () => {
  let project: TempProject;
  let home: Sandbox;
  beforeEach(async () => {
    project = await tinyProject();
    home = await makeHome();
    const file = (name: string) => path.join(project.dir, name);
    await mkdir(file('figures'), { recursive: true });
    await mkdir(file('slides'), { recursive: true });
    await writeFile(file('figures/other.png'), PNG);
    await writeFile(
      file('scripts/plot.py'),
      `import base64\nopen('figures/curve.png', 'wb').write(base64.b64decode('${PNG.toString('base64')}'))\n`,
    );
    await appendFile(file('.acadus/manifest.yaml'), MANIFEST);
    await writeFile(file('slides/talk.tex'), TALK);
  });
  afterEach(async () => {
    await project.dispose();
    await home.dispose();
  });

  // Each call is a process of its own for the person, and starts here without a graph too.
  const tool = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    const run = await cli(['tool', name, JSON.stringify(args)], {
      cwd: project.dir,
      home: home.home,
    });
    expect(run.code, run.stderr).toBe(0);
    return JSON.parse(run.stdout) as unknown;
  };
  const inspect = async (slide: number): Promise<Inspected> =>
    (await tool('slides_inspect', { file: 'slides/talk.tex', slide })) as Inspected;
  const images = (elements: Element[]): Element[] =>
    elements.flatMap((e) => (e.children ? images(e.children) : e.kind === 'image' ? [e] : []));

  it('marks values and figures that are out of date without another call before it', async () => {
    await tool('regenerate', { producerId: 'summary' });
    await tool('regenerate', { producerId: 'plot' });
    expect((await inspect(0)).values).toEqual([expect.not.objectContaining({ stale: true })]);
    const fresh = images((await inspect(1)).elements);
    expect(fresh.map((e) => [e.figure, e.stale])).toEqual([
      ['curve', undefined],
      [undefined, undefined],
    ]);

    await appendFile(path.join(project.dir, 'scripts/summary.py'), '\n# changed\n');
    await appendFile(path.join(project.dir, 'scripts/plot.py'), '\n# changed\n');
    expect((await inspect(0)).values).toMatchObject([{ id: 'accuracy', stale: true }]);
    const changed = images((await inspect(1)).elements);
    expect(changed.map((e) => [e.figure, e.stale])).toEqual([
      ['curve', true],
      [undefined, undefined],
    ]);
  });
});
