/** The custom editor of `*.tikz` files (priority `option`). */
export const TIKZ_EDITOR_VIEW_TYPE = 'acadus.tikzEditor';
/** The editor beside the source, for one picture of a `.tex` or `.tikz` file. */
export const TIKZ_PANEL_VIEW_TYPE = 'acadus.tikzEditorPanel';

export const TIKZ_COMMANDS = {
  edit: 'acadus.tikz.edit',
  new: 'acadus.tikz.new',
  /** Bound to the keys the page handles itself, so that VS Code does not act on them too. Does nothing. */
  keyHandled: 'acadus.tikz.keyHandled',
  /** The open editors, for the integration tests. */
  sessions: 'acadus.tikz.sessions',
  /** Delivers a message as if the page had sent it. Only in the integration tests. */
  receive: 'acadus.tikz.receive',
} as const;
