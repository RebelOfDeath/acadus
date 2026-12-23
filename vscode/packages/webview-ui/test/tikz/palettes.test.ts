import { describe, expect, it } from 'vitest';
import {
  PALETTES,
  insertBlock,
  keptStyles,
  paletteOf,
  recolored,
  stylesFor,
} from '../../src/tikz/blocks';
import { blockPicture } from '../../src/tikz/blocks/preview';
import { BLOCKS } from '../../src/tikz/blocks';
import { paletteAction } from '../../src/tikz/panels/picture';
import { FakeEditor } from './fakeEditor';

const stages = blockPicture(BLOCKS.find((block) => block.id === 'figure-stages')!);

describe('palettes', () => {
  it.each(PALETTES.slice(1))('recolors the block styles to $id in one change', async (palette) => {
    const editor = await FakeEditor.open(
      stages.replace(
        'module/.style={',
        'mine/.style={fill=red},\n  mlp/.style={fill=red},\n  module/.style={',
      ),
    );
    const before = editor.source;
    const action = paletteAction(editor.engine, editor.snapshot, palette)!;
    expect(await editor.run(action, 'palette'), editor.messages.join()).toBe(true);
    expect(editor.snapshot.diagnostics).toEqual([]);
    expect(editor.source).toContain('mine/.style={fill=red}');
    // Its name is that of a block style, its form is the person's.
    expect(editor.source).toContain('mlp/.style={fill=red}');
    expect(editor.source).toContain(stylesFor(palette).encoder);
    // Only colors differ, and going back restores the picture.
    const colors = /\{rgb,255:[^}]*\}/g;
    expect(editor.source.replace(colors, 'C')).toBe(before.replace(colors, 'C'));
    await editor.run(paletteAction(editor.engine, editor.snapshot, PALETTES[0]!)!, 'back');
    expect(editor.source).toBe(before);
  });

  it('leaves a style alone that only shares its name, and names it', () => {
    const own = new Map([
      ['module', '{fill=red, very thick}'],
      ['module2', `{${stylesFor(PALETTES[0]!).module}}`],
      ['frame', '{draw=red}'],
    ]);
    expect(recolored('module', own.get('module')!, PALETTES[1]!)).toBeUndefined();
    expect(recolored('module2', own.get('module2')!, PALETTES[1]!)).toBeDefined();
    // Frames look the same in every palette, so there is nothing to say about one.
    expect(keptStyles(own)).toEqual(['module']);
  });

  it('is read from the picture, so that further blocks match it', async () => {
    const other = PALETTES[2]!;
    const styles = stylesFor(other);
    expect(paletteOf(new Map([['attention', styles.attention]])).id).toBe(other.id);
    expect(paletteOf(new Map()).id).toBe(PALETTES[0]!.id);
    const editor = await FakeEditor.open(
      `\\begin{tikzpicture}[attention/.style={${styles.attention}}]\n\\end{tikzpicture}\n`,
    );
    const asked: Readonly<Record<string, string>>[] = [];
    editor.insert = (snippet: { statements: string; styles?: Record<string, string> }) => {
      asked.push(snippet.styles ?? {});
      return Promise.resolve(true);
    };
    await insertBlock(editor, 'attention');
    expect(asked[0]).toMatchObject({ attention: styles.attention, token: styles.token });
  });
});
