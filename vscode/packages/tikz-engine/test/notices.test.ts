import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const at = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const outlines = 'vendor/core/src/text/tex/fonts/data/outlines';

// Copying a newer upstream over vendor/ would drop these, see vendor/UPSTREAM.md.
describe('license notices of the vendored engine', () => {
  it('stand at the top of the files that follow PGF', () => {
    const list = readFileSync(at('notices/pgf.txt'), 'utf8').split('notice at its top:')[1]!;
    const files = list
      .split('\n')
      .filter((line) => line.startsWith('  '))
      .flatMap((line) => {
        let folder = '';
        return [...line.matchAll(/([\w/-]+\/)?([\w-]+\.ts)/g)].map((match) => {
          folder = match[1] ?? folder;
          return `${folder}${match[2]}`;
        });
      });
    expect(files.length).toBe(18);
    for (const file of files) {
      const top = readFileSync(at(`vendor/core/src/${file}`), 'utf8').slice(0, 300);
      expect(top, file).toContain('LaTeX Project Public License 1.3c, clause 6');
    }
  });

  it('no converted font has a reserved name', () => {
    const reserved = [
      ...readFileSync(at('notices/amsfonts-OFL.txt'), 'utf8').matchAll(
        /^"(\S+)" is a Reserved Font Name/gm,
      ),
    ].map((match) => match[1]!);
    expect(reserved).toContain('cmr10');
    const shipped = readdirSync(at(outlines)).map((file) => file.replace('.generated.ts', ''));
    expect(shipped).toContain('acadus-modern-r10');
    expect(shipped.filter((name) => reserved.includes(name) || name.startsWith('rsfs'))).toEqual(
      [],
    );
  });
});
