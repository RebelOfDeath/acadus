import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandIds, ownCommandIds, shellCommandIds } from '../../../src/pdf/commands';
import { COMMAND_IDS } from '../../../src/contributes/commands';

const fragment = JSON.parse(
  readFileSync(path.join(__dirname, '..', '..', '..', 'contributions', 'pdf.json'), 'utf8'),
) as {
  customEditors: { viewType: string; priority: string; selector: { filenamePattern: string }[] }[];
  commands: { command: string; title: string; category: string }[];
  menus: Record<string, { command: string; when?: string }[]>;
  keybindings: { command: string }[];
  configuration: {
    title?: string;
    order?: number;
    properties: Record<string, { type: string; default: unknown }>;
  }[];
};

/** The commands E1's shell declares in `src/contributes/commands.ts`; the fragment must not repeat them. */
const DECLARED_BY_SHELL: readonly string[] = shellCommandIds;

describe('contributions/pdf.json', () => {
  it('registers the PDF custom editor with priority option (decision L18)', () => {
    expect(fragment.customEditors).toHaveLength(1);
    expect(fragment.customEditors[0]).toMatchObject({
      viewType: 'acadus.pdfViewer',
      priority: 'option',
    });
    expect(fragment.customEditors[0]?.selector).toEqual([{ filenamePattern: '*.pdf' }]);
  });

  it('declares every acadus.pdf.* command the code handles, and nothing the shell declares', () => {
    const declared = fragment.commands.map((c) => c.command);
    for (const id of commandIds.filter((c) => c.startsWith('acadus.pdf.')))
      expect(declared).toContain(id);
    for (const id of declared) {
      expect(commandIds).toContain(id);
      expect(DECLARED_BY_SHELL).not.toContain(id);
    }
    expect(new Set(declared).size).toBe(declared.length);
  });

  it('leaves the three commands of the shell to the shell, and the shell declares them', () => {
    for (const id of shellCommandIds) expect(COMMAND_IDS.has(id)).toBe(true);
    for (const id of ownCommandIds) expect(COMMAND_IDS.has(id)).toBe(false);
  });

  it('gives every command the Acadus category and a title without the category', () => {
    for (const c of fragment.commands) {
      expect(c.category).toBe('Acadus');
      expect(c.title).not.toMatch(/^Acadus/);
    }
  });

  it('only refers to declared commands in menus and keybindings', () => {
    const declared = new Set([...fragment.commands.map((c) => c.command), ...DECLARED_BY_SHELL]);
    for (const items of Object.values(fragment.menus))
      for (const m of items) expect(declared.has(m.command)).toBe(true);
    for (const k of fragment.keybindings) expect(declared.has(k.command)).toBe(true);
  });

  it('hides the log command from the palette and scopes the viewer commands to the viewer', () => {
    const palette = fragment.menus['commandPalette'] ?? [];
    expect(palette.find((m) => m.command === 'acadus.pdf.showCompileLog')?.when).toBe('false');
    expect(palette.find((m) => m.command === 'acadus.pdf.find')?.when).toContain(
      'acadus.pdfViewer',
    );
  });

  it('adds its settings as one configuration section after the generated ones', () => {
    expect(fragment.configuration).toHaveLength(1);
    const section = fragment.configuration[0];
    expect(section?.title).toBe('PDF Viewer');
    expect(section?.order).toBeGreaterThan(11);
    expect(Object.keys(section?.properties ?? {}).sort()).toEqual([
      'acadus.pdf.followCaret',
      'acadus.pdf.openPreviewAutomatically',
    ]);
    expect(section?.properties['acadus.pdf.followCaret']).toMatchObject({
      type: 'boolean',
      default: true,
    });
  });
});
