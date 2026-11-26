/**
 * The four formatting toggles keep their PyCharm keys (decision L5), scoped to LaTeX editors so no default
 * binding changes elsewhere. In `.tex` files Cmd/Ctrl+Shift+B therefore toggles bold; `Acadus: Compile
 * Manuscript` has its own command, and users can rebind any of these.
 */
export interface KeybindingSpec {
  readonly command: string;
  readonly key: string;
  readonly mac: string;
  readonly when: string;
}

const WHEN = 'editorLangId == latex && editorTextFocus && !editorReadonly';

export const KEYBINDINGS: readonly KeybindingSpec[] = [
  { command: 'acadus.toggleBold', key: 'ctrl+shift+b', mac: 'cmd+shift+b', when: WHEN },
  { command: 'acadus.toggleItalic', key: 'ctrl+i', mac: 'cmd+i', when: WHEN },
  { command: 'acadus.toggleUnderline', key: 'ctrl+u', mac: 'cmd+u', when: WHEN },
  { command: 'acadus.toggleLink', key: 'ctrl+alt+shift+r', mac: 'cmd+alt+shift+r', when: WHEN },
];
