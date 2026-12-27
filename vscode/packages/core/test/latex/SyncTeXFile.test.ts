import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { InMemoryFileSystem } from '../../src/testing';
import { parseSyncTeXFile, SyncTeXTrimmer, trimBoxes, type PdfBox } from '../../src/latex';

// A paragraph on source lines 9 to 11, ended by the blank line 12, on three lines of a column 200 pt wide. With this unit
// the positions are points. The records inside a word name the line of the glue before it, as TeX writes them.
const FILE = `SyncTeX Version:1
Input:1:/p/paper/./main.tex
Input:2:/tex/article.cls
Output:pdf
Magnification:1000
Unit:65782
X Offset:0
Y Offset:0
Content:
!100
{1
[1,30:50,700:200,600,0
(1,12:50,100:200,7,2
h1,12:50,100:10,0,0
x1,12:90,100
k1,9:94,100:4
x1,9:120,100
k1,9:124,100:4
x1,9:160,100
k1,10:124,100:-1
x1,10:180,100
k1,10:184,100:4
x1,10:250,100
k1,10:250,100:0
)
(1,12:50,112:200,7,2
x1,12:80,112
k1,10:84,112:4
(1,10:84,112:30,7,0
x1,10:114,112
)
k1,10:118,112:4
x1,11:160,=
k1,11:164,112:4
x1,11:250,112
k1,12:250,112:0
)
(1,12:50,124:200,7,2
x1,12:70,124
g1,11:74,124
x1,11:95,124
k1,12:250,124:155
g1,12:250,124
)
]
}1
Postamble:
`;

const FIRST: PdfBox = { page: 1, x: 50, y: 102, width: 200, height: 9 };
const SECOND: PdfBox = { ...FIRST, y: 114 };
const THIRD: PdfBox = { ...FIRST, y: 126 };

function spans(boxes: PdfBox[]): number[][] {
  return boxes.map((b) => [b.y, Math.round(b.x), Math.round(b.x + b.width)]);
}

describe('trimBoxes', () => {
  const file = parseSyncTeXFile(FILE);
  const trim = (line: number, boxes = [FIRST, SECOND, THIRD], tags = [1]): number[][] =>
    spans(trimBoxes(boxes, file, new Set(tags), line));

  it('starts at the first word of the source line and ends at its last one', () => {
    expect(trim(9)).toEqual([[102, 60, 120]]);
    expect(trim(10)).toEqual([
      [102, 124, 250],
      [114, 50, 114],
    ]);
    expect(trim(11)).toEqual([
      [114, 118, 250],
      [126, 50, 95],
    ]);
  });

  it('leaves the boxes as they are when no word is known to be of the line, or the file is another one', () => {
    const whole = [
      [102, 50, 250],
      [114, 50, 250],
      [126, 50, 250],
    ];
    expect(trim(20)).toEqual(whole);
    expect(trim(10, undefined, [2])).toEqual(whole);
  });

  it('keeps a box that the file does not have', () => {
    const point = { page: 1, x: 50, y: 300, width: 200, height: 10 };
    expect(trim(9, [FIRST, point])).toEqual([
      [102, 60, 120],
      [300, 50, 250],
    ]);
    expect(trim(9, [{ ...FIRST, page: 2 }])).toEqual([[102, 50, 250]]);
  });

  it('reads damaged text without an error', () => {
    expect(parseSyncTeXFile('').lines.size).toBe(0);
    expect(parseSyncTeXFile(')\n]\n{x\n(1,2:3\nk1,1:5,5:1\nInput:\n').lines.size).toBe(0);
  });
});

describe('SyncTeXTrimmer', () => {
  const run = async (
    files: Record<string, string | Uint8Array>,
    tex: string,
  ): Promise<number[][]> =>
    spans(
      await new SyncTeXTrimmer(new InMemoryFileSystem(files)).trim(
        [FIRST, SECOND, THIRD],
        tex,
        9,
        '/p/paper/main.pdf',
      ),
    );
  const tex = { '/p/paper/main.tex': 'x', '/p/other/main.tex': 'x' };

  it('reads the compressed and the plain file beside the PDF', async () => {
    const gz = { ...tex, '/p/paper/main.synctex.gz': gzipSync(FILE) };
    expect(await run(gz, '/p/paper/main.tex')).toEqual([[102, 60, 120]]);
    expect(await run({ ...tex, '/p/paper/main.synctex': FILE }, '/p/paper/main.tex')).toEqual([
      [102, 60, 120],
    ]);
    // A file of the same name in another folder is another file.
    expect(await run(gz, '/p/other/main.tex')).toHaveLength(3);
  });

  it('marks whole lines when the file is missing or damaged', async () => {
    expect(await run(tex, '/p/paper/main.tex')).toHaveLength(3);
    const damaged = { ...tex, '/p/paper/main.synctex.gz': 'not gzip' };
    expect(await run(damaged, '/p/paper/main.tex')).toHaveLength(3);
  });

  it('reads the file again after a compile', async () => {
    const fs = new InMemoryFileSystem({ ...tex, '/p/paper/main.synctex': 'Content:\n' });
    const trimmer = new SyncTeXTrimmer(fs);
    const trim = (): Promise<PdfBox[]> =>
      trimmer.trim([FIRST], '/p/paper/main.tex', 9, '/p/paper/main.pdf');
    expect(spans(await trim())).toEqual([[102, 50, 250]]);
    fs.setFile('/p/paper/main.synctex', FILE);
    expect(spans(await trim())).toEqual([[102, 60, 120]]);
  });
});
