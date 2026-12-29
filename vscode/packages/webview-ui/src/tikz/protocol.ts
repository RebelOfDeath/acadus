import type { GraphicAsset, IconShape, TextRange } from '@acadus/tikz-engine';
import type { ProtocolSpec } from '../protocol';

/**
 * Messages between a host (the VS Code extension, the JetBrains plugin) and the diagram editor page. The host owns the
 * document, its undo history, the disk and TeX. The page owns the engine, the canvas and the selection. All offsets are
 * UTF-16 units into the document without the context.
 */

/** The document as the host has it. `version` rises with every change, whoever made it. */
export interface DocumentState {
  source: string;
  version: number;
}

export interface EditorSettings {
  /** Snap to the grid and to other elements. */
  snap: boolean;
  grid: boolean;
  /** Compile the picture with TeX a moment after each change. */
  autoPreview: boolean;
}

/** A width of the paper's layout, offered as a guide on the canvas. */
export interface PaperWidth {
  label: string;
  widthPt: number;
}

export interface OpenState extends DocumentState {
  /** Shown in the header: the file name. */
  title: string;
  figureIndex: number;
  /** Text TeX reads before this document (the preamble of the paper that inputs it). Empty when the document has its own. */
  context: string;
  /** False when the document cannot be edited. */
  editable: boolean;
  settings: EditorSettings;
  paperWidths: PaperWidth[];
  /** The host answers the icon requests. The page has no Icons tab otherwise. */
  icons?: boolean;
}

export type ApplyResult =
  | { ok: true; version: number }
  /** `stale`: the document changed since `baseVersion`; a `document` event with the new text follows or has arrived. */
  | { ok: false; stale: boolean; reason: string };

/** An image that is now a file of the project. `path` is what `\includegraphics` has to say. */
export interface ImportedImage {
  path: string;
  asset: GraphicAsset;
  /** Set when the file TeX reads differs from the one given, for example an SVG that was converted to PDF. */
  note?: string;
}

export type ImportResult =
  | { ok: true; image: ImportedImage }
  /** The host has no program to turn this SVG into a PDF. The page draws it to a PNG and calls again with that. */
  | { ok: false; needsRaster: true }
  | { ok: false; needsRaster: false; reason: string };

export interface PreviewProblem {
  message: string;
  /** Line in the document (from 1), when TeX named one that is in it. */
  line?: number;
}

export type PreviewResult =
  | { ok: true; svg: string; durationMs: number; version: number }
  | {
      ok: false;
      /** `no-tex`: TeX or dvisvgm is not installed. `cancelled`: a newer preview replaced it. */
      kind: 'no-tex' | 'cancelled' | 'failed';
      problems: PreviewProblem[];
      log?: string;
      version: number;
    };

/** An icon of an open icon set, which the page turns into TikZ paths. */
export interface FoundIcon {
  /** `set:name`. */
  id: string;
  set: string;
  license: string;
  /** From a downloaded pack. */
  offline: boolean;
  shape: IconShape;
}

export interface IconPackState {
  id: string;
  name: string;
  description: string;
  icons: number;
  sizeMb: number;
  installed: boolean;
}

export interface IconStatus {
  /** Whether the person lets searches go to Iconify. Off at first. */
  online: boolean;
  packs: IconPackState[];
}

export type ExportFormat = 'pdf' | 'svg' | 'png' | 'tex';

/** What the host of an editor with an icon search answers. */
export interface IconRequests {
  iconStatus: { params: Record<string, never>; result: IconStatus };
  searchIcons: { params: { query: string }; result: { icons: FoundIcon[]; problem?: string } };
  setOnlineIcons: { params: { online: boolean }; result: IconStatus };
  /** Download a pack for use without a connection, or delete it. */
  changeIconPack: { params: { id: string; installed: boolean }; result: IconStatus };
}

export interface TikzProtocol extends ProtocolSpec {
  requests: IconRequests & {
    /** Replace one range of the document as one undo step. `label` names the step. */
    applyChange: {
      params: { baseVersion: number; range: TextRange; text: string; label: string };
      result: ApplyResult;
    };
    loadGraphics: { params: { names: string[] }; result: Record<string, GraphicAsset> };
    importImage: {
      params: { name: string; mimeType: string; dataBase64: string };
      result: ImportResult;
    };
    /** Show the host's file dialog for images. An empty list when the person cancels. */
    pickImages: { params: Record<string, never>; result: ImportResult[] };
    /** Files of the workspace dragged from the editor's file list, by their URI. */
    importUris: { params: { uris: string[] }; result: ImportResult[] };
    renderPreview: { params: { version: number }; result: PreviewResult };
    /** Add `\usetikzlibrary` lines where the preamble is, after asking. False when declined. */
    addLibraries: { params: { libraries: string[] }; result: boolean };
    /** Write the compiled picture where the person chooses. False when cancelled. */
    exportPicture: { params: { format: ExportFormat }; result: boolean };
  };
  events: {
    open: OpenState;
    /** The document changed: typing in the source, undo, an agent, or a change of this page. */
    document: DocumentState & { context: string };
    /** The caret or selection in the source editor. The page selects the element there. */
    sourceSelection: { range: TextRange };
    /** Image files changed on disk. */
    graphicsChanged: { names: string[] };
    settings: EditorSettings;
  };
  notifications: {
    /** What is selected on the canvas, so that the host can show it in the source editor. */
    selection: { ranges: TextRange[] };
    /** Move the focus to the source editor at `range`. */
    openSource: { range?: TextRange };
    figure: { index: number };
    undo: void;
    redo: void;
    setSettings: EditorSettings;
  };
}
