import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { fontFor, textWidth } from '../../src/pptx/fonts';
import { Ink } from '../../src/pptx/ink';
import { Package } from '../../src/pptx/opc';
import { changesInside, showsAt, textAtStep } from '../../src/pptx/overlay';
import { isRightToLeft, safeLink } from '../../src/pptx/paragraphs';
import { decodePng, imageSize, inflate } from '../../src/pptx/png';
import { tableProblem, tableRules, verticalLines } from '../../src/pptx/table';
import { todayText } from '../../src/pptx/today';
import { parseTable } from '../../src/tables';
import { timingXml, transitionXml } from '../../src/pptx/timing';
import { escapeAttribute, escapeText, utf8 } from '../../src/pptx/xml';
import { crc32, zip } from '../../src/pptx/zip';
import { png, unzip } from './helpers';

describe('XML text', () => {
  it('escapes markup and leaves out characters that XML forbids', () => {
    expect(escapeText('a < b & c > d')).toBe('a &lt; b &amp; c &gt; d');
    expect(escapeText('x\u0000\u0008\u000b\u001f\ufffey\tz')).toBe('xy\tz');
    expect(escapeAttribute('"a"\nb\tc')).toBe('&quot;a&quot;&#10;b&#9;c');
  });

  it('replaces halves of surrogate pairs and keeps whole ones', () => {
    expect(escapeText('\ud835\udca9 \ud835 \udca9')).toBe('\ud835\udca9 \ufffd \ufffd');
  });

  it('writes UTF-8 as the platform does', () => {
    const text = 'a\u00e9\u20ac\ud83d\ude00\u05d0\u4e2d';
    expect([...utf8(text)]).toEqual([...new TextEncoder().encode(text)]);
  });
});

describe('the archive', () => {
  it('has readable entries with the right checksums', () => {
    expect(crc32(utf8('123456789'))).toBe(0xcbf43926);
    const files = unzip(
      zip(
        [
          { name: 'a.xml', data: utf8('<a/>') },
          { name: 'm\u00fc/b.bin', data: new Uint8Array([1, 2, 3]) },
        ],
        new Date('1970-01-01T00:00:00Z'),
      ),
    );
    expect([...files.keys()]).toEqual(['a.xml', 'm\u00fc/b.bin']);
    expect([...(files.get('m\u00fc/b.bin') ?? [])]).toEqual([1, 2, 3]);
  });

  it('keeps equal pictures once and leaves out pictures that nothing uses', () => {
    const pack = new Package();
    const used = pack.addMedia(new Uint8Array([1, 2]), 'png');
    expect(pack.addMedia(new Uint8Array([1, 2]), 'png')).toBe(used);
    const unused = pack.addMedia(new Uint8Array([1, 3]), 'jpeg');
    const list = pack.relationshipsOf('ppt/slides/slide1.xml');
    expect(list.part('image', used)).toBe('rId1');
    expect(list.part('image', used)).toBe('rId1');
    expect(list.xml()).toContain('Target="../media/image1.png"');
    pack.addXml('ppt/slides/slide1.xml', 'x/y', '<a/>');
    const files = unzip(pack.build(new Date(0)));
    expect(files.has(used)).toBe(true);
    expect(files.has(unused)).toBe(false);
  });
});

describe('pictures', () => {
  it('decompresses what zlib writes, at every level', () => {
    const data = Uint8Array.from({ length: 70000 }, (_, i) => ((i * i) % 251) ^ (i >> 7));
    for (const level of [0, 1, 6, 9]) {
      expect(inflate(deflateSync(data, { level }), data.length)).toEqual(data);
    }
    expect(inflate(deflateSync(data), 10)).toBeUndefined();
    expect(inflate(new Uint8Array([120, 156, 7]), 10)).toBeUndefined();
  });

  it('reads the pixels of a PNG', () => {
    const image = decodePng(png(3, 2, (x, y) => [x * 10, y * 10, 7, x === 2 ? 0 : 255]));
    expect(image).toMatchObject({ width: 3, height: 2 });
    expect([...(image?.rgba.subarray(16, 24) ?? [])]).toEqual([10, 10, 7, 255, 20, 10, 7, 0]);
    expect(decodePng(new Uint8Array([1, 2, 3]))).toBeUndefined();
  });

  it('reads sizes of PNG and JPEG', () => {
    expect(imageSize(png(5, 4, () => [0, 0, 0, 0]))).toEqual({ type: 'png', width: 5, height: 4 });
    const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 17, 8, 1, 2, 3, 4, 0, 0];
    expect(imageSize(new Uint8Array(jpeg))).toEqual({ type: 'jpeg', width: 772, height: 258 });
    expect(imageSize(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBeUndefined();
  });

  it('finds edges, fills and what is outside', () => {
    // 100 pixels are 10 cm: a title bar over a body, and something far away from both.
    const image = decodePng(
      png(100, 60, (x, y) => {
        if (x >= 10 && x < 60 && y >= 10 && y < 20) return [200, 0, 0, 255];
        if (x >= 10 && x < 60 && y >= 20 && y < 40) return [0, 0, 200, 255];
        if (x >= 80 && x < 90 && y >= 50 && y < 55) return [0, 0, 0, 255];
        return [0, 0, 0, 0];
      }),
    );
    const ink = new Ink(image!, 10);
    const block = ink.bounds({ x: 0, y: 0, width: 7, height: 6 })!;
    expect(block).toEqual({ x: 1, y: 1, width: 5, height: 3 });
    const { fills, radius } = ink.fills(block)!;
    expect(radius).toBe(0);
    expect(fills).toEqual([
      { color: '#c80000', y: 1, height: 1 },
      { color: '#0000c8', y: 2, height: 2 },
    ]);
    const outside = ink.outside([block]);
    expect(outside).toHaveLength(1);
    expect(outside[0]!.x).toBeCloseTo(8);
    expect(ink.bounds({ x: 0, y: 5, width: 2, height: 1 })).toBeUndefined();
  });
});

describe('fonts', () => {
  it('maps TeX families to fonts every program has', () => {
    expect(fontFor('cmss').name).toBe('Arial');
    expect(fontFor('lmtt').name).toBe('Courier New');
    expect(fontFor('FiraMono-TLF').name).toBe('Courier New');
    expect(fontFor('lmr').name).toBe('Times New Roman');
    expect(fontFor('ptm').name).toBe('Times New Roman');
    expect(fontFor('FiraSans(0)').name).toBe('Arial');
    expect(fontFor('phv').scale).toBe(1);
  });

  it('measures text', () => {
    expect(textWidth('ab ', 'Arial', false)).toBeCloseTo(1.39);
    expect(textWidth('iii', 'Courier New', true)).toBeCloseTo(1.8);
    expect(textWidth('e\u0301', 'Times New Roman', false)).toBeCloseTo(0.444);
  });
});

describe('text helpers', () => {
  it('takes the direction of the first letter that has one', () => {
    expect(isRightToLeft('12 \u05e9\u05dc\u05d5\u05dd abc')).toBe(true);
    expect(isRightToLeft('abc \u05e9')).toBe(false);
    expect(isRightToLeft('123')).toBe(false);
  });

  it('opens only web and mail addresses', () => {
    expect(safeLink('https://example.org/a?b=1&c=2#d')).toBe('https://example.org/a?b=1&c=2#d');
    expect(safeLink('https://example.org/100%')).toBe('https://example.org/100%25');
    expect(safeLink('https://example.org/\u00fc')).toBe('https://example.org/%C3%BC');
    expect(safeLink('mailto:a@example.org')).toBe('mailto:a@example.org');
    expect(safeLink('javascript:alert(1)')).toBeUndefined();
    expect(safeLink('file:///etc/passwd')).toBeUndefined();
    expect(safeLink('https://a b')).toBeUndefined();
  });
});

describe('overlay specifications', () => {
  it('knows on which steps something shows', () => {
    expect(showsAt([], 4)).toBe(true);
    expect(showsAt([{ from: 2, to: 3 }, { from: 5 }], 4)).toBe(false);
    expect(showsAt([{ from: 2, to: 3 }, { from: 5 }], 9)).toBe(true);
  });

  it('sees changes inside text', () => {
    expect(changesInside('a \\alert<2>{b}')).toBe(true);
    expect(changesInside('a \\pause b')).toBe(true);
    expect(changesInside('a \\alert{b} $x<y$')).toBe(false);
    expect(changesInside('a \\pausename')).toBe(false);
  });

  it('gives the text of one step', () => {
    const text = 'a \\alert<2>{b} \\only<1>{c}\\only<2->{d \\textbf<3>{e}}';
    expect(textAtStep(text, 1)).toBe('a {b} c');
    expect(textAtStep(text, 2)).toBe('a \\alert{b} d {e}');
    expect(textAtStep(text, 3)).toBe('a {b} d \\textbf{e}');
    expect(textAtStep('\\textcolor<2>{red}{x}', 1)).toBe('{x}');
    expect(textAtStep('\\alt<2>{x}{y}', 1)).toBe('y');
  });

  it('gives up on hidden places and on relative steps', () => {
    expect(textAtStep('a \\uncover<2>{b}', 1)).toBeUndefined();
    expect(textAtStep('a \\uncover<2>{b}', 2)).toBe('a b');
    expect(textAtStep('a \\alert<+->{b}', 1)).toBeUndefined();
  });
});

describe('tables', () => {
  const read = (source: string) => {
    const range = { from: 0, to: source.length };
    const table = parseTable(source, range)!;
    return { table, range };
  };
  const rest = (body: string, columns = 'll') => {
    const source = `\\begin{tabular}{${columns}}${body}\\end{tabular}`;
    return tableProblem(source, read(source).table);
  };

  it('finds rules and lines', () => {
    const source = `\\begin{tabular}{@{}l|r*{2}{c|}@{}}
      \\toprule
      Name & \\multicolumn{3}{c}{All \\& more} \\\\ % \\hline
      \\cmidrule(lr){2-4}
      a & 1 & 2 & \\\\[2pt]
      \\bottomrule
    \\end{tabular}`;
    const { table, range } = read(source);
    expect(tableRules(source, table, range)).toEqual([
      { row: 0, from: 0, to: 3, width: 0.8, spaced: true },
      { row: 1, from: 1, to: 3, width: 0.3, spaced: true },
      { row: 2, from: 0, to: 3, width: 0.8, spaced: true },
    ]);
    expect([...verticalLines(table.columns)]).toEqual([1, 3, 4]);
    expect(tableProblem(source, table)).toBeUndefined();
  });

  it('says why a table cannot be native', () => {
    expect(rest('a & b')).toBeUndefined();
    expect(rest('a & b & c')).toContain('more cells');
    expect(rest('a', 'S')).toContain('decimal point');
    expect(rest('a & b', 'l@{--}l')).toContain('between its columns');
    expect(rest('a & b', '@{}l@{\\hspace{1cm}}l')).toBeUndefined();
    expect(rest('a & b', '>{\\bfseries}ll')).toContain('look of its cells');
    expect(rest('\\begin{tabular}{l}a\\end{tabular} & b')).toContain('\\begin');
  });
});

describe('the day', () => {
  const day = new Date(2026, 11, 29, 23, 30);
  const today = (preamble: string) => todayText(preamble, day);

  it('has the form of English LaTeX', () => {
    const text = 'December 29, 2026';
    expect(today('\\documentclass{beamer}')).toBe(text);
    expect(today('\\usepackage[english]{babel}')).toBe(text);
    expect(today('\\documentclass[american]{beamer}\\usepackage{babel}')).toBe(text);
    expect(today('\\usepackage{polyglossia}\\setdefaultlanguage{english}')).toBe(text);
    expect(today('% \\usepackage[ngerman]{babel}')).toBe(text);
  });

  it('is not known in another language or form', () => {
    for (const preamble of [
      '\\usepackage[ngerman]{babel}',
      '\\usepackage[ngerman,english]{babel}',
      '\\usepackage[british]{babel}',
      '\\documentclass[dutch]{beamer}\\usepackage{babel}',
      '\\usepackage[english]{babel}\\babelprovide[main]{french}',
      '\\setmainlanguage{french}',
      '\\setdefaultlanguage[variant=uk]{english}',
      '\\usepackage{booktabs,datetime2}',
      '\\def\\today{Monday}',
    ]) {
      expect(today(preamble), preamble).toBeUndefined();
    }
  });
});

describe('animations', () => {
  it('shows and hides on clicks, with what comes together in one click', () => {
    const xml = timingXml(
      [
        { shape: 2, visible: [false, true, false], text: true },
        { shape: 3, visible: [false, true, true], text: false },
        { shape: 4, paragraph: 1, visible: [false, false, true], text: true },
      ],
      3,
    );
    expect(xml.match(/nodeType="clickEffect"/g)).toHaveLength(2);
    expect(xml.match(/nodeType="withEffect"/g)).toHaveLength(2);
    expect(xml.match(/presetClass="exit"/g)).toHaveLength(1);
    expect(xml).toContain('<p:spTgt spid="4"><p:txEl><p:pRg st="1" end="1"/></p:txEl></p:spTgt>');
    expect(xml).toContain(
      '<p:bldLst><p:bldP spid="2" grpId="0"/><p:bldP spid="2" grpId="1"/><p:bldP spid="4" grpId="0" build="p"/></p:bldLst>',
    );
    const ids = [...xml.matchAll(/<p:cTn id="(\d+)"/g)].map((match) => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('is empty when nothing changes', () => {
    expect(timingXml([{ shape: 2, visible: [true, true], text: true }], 2)).toBe('');
    expect(transitionXml(undefined)).toBe('');
    expect(transitionXml('transreplace')).toBe('');
    expect(transitionXml('transfade')).toContain('<p:fade/>');
  });
});
