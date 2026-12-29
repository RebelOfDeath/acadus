/** The custom editor of `*.tex` files (priority `option`). */
export const SLIDES_EDITOR_VIEW_TYPE = 'acadus.slideEditor';
/** The slide editor beside the source. */
export const SLIDES_PANEL_VIEW_TYPE = 'acadus.slideEditorPanel';

export const SLIDES_COMMANDS = {
  edit: 'acadus.slides.edit',
  new: 'acadus.slides.new',
  exportPowerPoint: 'acadus.slides.exportPowerPoint',
  exportPdf: 'acadus.slides.exportPdf',
  present: 'acadus.slides.present',
  /** Bound to the keys the page handles itself, so that VS Code does not act on them too. Does nothing. */
  keyHandled: 'acadus.slides.keyHandled',
  /** The open editors, for the integration tests. */
  sessions: 'acadus.slides.sessions',
  /** Delivers a message as if the page had sent it. Only in the integration tests. */
  receive: 'acadus.slides.receive',
  /** Answers the next file dialog, which nobody can click in a test window. Only in the integration tests. */
  answer: 'acadus.slides.answer',
} as const;

/** The active text editor shows a Beamer deck. */
export const DECK_CONTEXT_KEY = 'acadus.beamerDeck';
/** Something that takes typing has the focus in the slide editor. */
export const TYPING_CONTEXT_KEY = 'acadus.slidesTyping';
