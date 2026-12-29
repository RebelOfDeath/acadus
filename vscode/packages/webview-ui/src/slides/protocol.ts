import type { MarkedSource, PptxReport, TextRange } from '@acadus/slides';
import type { ProtocolSpec } from '../protocol';
import type { IconRequests } from '../tikz/protocol';

/**
 * Messages between a host (the VS Code extension, the JetBrains plugin) and the slide editor page. The host owns the
 * document, its undo history, the disk and TeX. The page owns the model of the deck, the canvas, the selection and the
 * PowerPoint file. All offsets are UTF-16 units into the document, whose lines end in `\n` here.
 */

export interface DocumentState {
  source: string;
  /** Rises with every change, whoever made it. */
  version: number;
}

export interface SlideEditorSettings {
  snap: boolean;
  grid: boolean;
  /** Show the notes below the canvas. */
  notes: boolean;
}

/** A generated value of the project, for `\acadusvalue{id}`. */
export interface ValueInfo {
  id: string;
  value: string;
  /** Its producer or inputs changed since the last run. */
  stale: boolean;
  description?: string;
}

export interface TemplateInfo {
  id: string;
  name: string;
  description: string;
  origin: 'built-in' | 'project' | 'personal';
  /** A `data:` URL. */
  preview?: string;
  /** Packages of the template that this TeX installation lacks. */
  missing: string[];
}

export interface OpenState extends DocumentState {
  /** The file name, shown in the header. */
  title: string;
  /** The preamble of the file that inputs this one. Empty when the document has its own. */
  preamble: string;
  editable: boolean;
  settings: SlideEditorSettings;
  values: ValueInfo[];
  /** Slide to show first. */
  slide: number;
}

export type ApplyResult =
  | { ok: true; version: number }
  /** `stale`: the document changed since `baseVersion`; a `document` event follows or has arrived. */
  | { ok: false; stale: boolean; reason: string };

export interface CompileProblem {
  message: string;
  /** Line in the document (from 1), when TeX named one that is in it. */
  line?: number;
}

export interface CompiledPages {
  pdfBase64: string;
  marks: string;
  /** Slides that are taller than the page: a line of the slide, usually its last, and by how much. */
  overfull?: { line: number; cm: number }[];
}

export type CompileResult =
  | (CompiledPages & { ok: true; durationMs: number })
  | {
      ok: false;
      kind: 'no-tex' | 'cancelled' | 'failed';
      problems: CompileProblem[];
      log?: string;
      /** The pages TeX made in spite of the errors. */
      partial?: CompiledPages;
    };

export interface ImportedImage {
  /** What `\includegraphics` has to say. */
  path: string;
  widthCm: number;
  heightCm: number;
  note?: string;
}

export type ImportResult =
  | { ok: true; image: ImportedImage }
  | { ok: false; reason: string }
  /** No program here turns this SVG into a PDF. The page draws it to a PNG and calls again with that. */
  | { ok: false; needsRaster: true; reason: string };

export interface SlidesProtocol extends ProtocolSpec {
  requests: IconRequests & {
    /** Replace ranges of the document as one undo step. The ranges are those of `baseVersion` and do not overlap. */
    applyChanges: {
      params: {
        baseVersion: number;
        changes: { range: TextRange; text: string }[];
        label: string;
      };
      result: ApplyResult;
    };
    /**
     * Run TeX on a marked copy. A newer request with the same `scope` and `lane` cancels an older one. `slide` compiles use the
     * auxiliary files of the last `deck` compile. `layer` compiles are those of an export.
     */
    compile: {
      params: { source: MarkedSource; scope: 'slide' | 'deck' | 'layer'; lane?: string };
      result: CompileResult;
    };
    importImage: {
      params: { name: string; mimeType: string; dataBase64: string };
      result: ImportResult;
    };
    pickImages: { params: Record<string, never>; result: ImportResult[] };
    /** Files of the workspace dragged from the editor's file list, by their URI. */
    importUris: { params: { uris: string[] }; result: ImportResult[] };
    /** An included PNG or JPEG as it is on disk. Null for another format or a missing file. */
    readImage: {
      params: { name: string };
      result: { dataBase64: string; type: 'png' | 'jpeg' } | null;
    };
    listTemplates: { params: Record<string, never>; result: TemplateInfo[] };
    /** Replace the theme part of the deck, as one undo step. The page has compiled nothing yet when this returns. */
    applyTemplate: { params: { id: string }; result: ApplyResult };
    /** Ask for a name and save this deck's look as a template. Null when cancelled. */
    saveTemplate: { params: Record<string, never>; result: TemplateInfo | null };
    /** Ask for a folder or a `.tex` file and add it as a template. Null when cancelled. */
    addTemplate: { params: Record<string, never>; result: TemplateInfo | null };
    /** Show the host's save dialog and write the file. False when cancelled. */
    saveFile: {
      params: { suggestedName: string; extension: 'pptx' | 'pdf'; dataBase64: string };
      result: boolean;
    };
    /**
     * Open the presentation in the person's browser, which can go full screen. `html` is one file with everything in it:
     * the slides, the notes and the clock. The host writes it to its cache folder, never into the project.
     */
    present: { params: { html: string }; result: boolean };
  };
  /** Page to host. */
  notifications: {
    ready: void;
    /** The slide and the elements that are selected, for the source editor and to restore the page later. */
    selection: { slide: number; ranges: TextRange[] };
    openSource: { range: TextRange };
    /** Open the diagram editor on this picture of the document. */
    editDiagram: { figureIndex: number };
    undo: void;
    redo: void;
    setSettings: SlideEditorSettings;
    /** The export finished; the host may show the report. */
    exported: { report: PptxReport };
    error: { message: string };
  };
  /** Host to page. */
  events: {
    open: OpenState;
    document: DocumentState & { preamble: string };
    values: { values: ValueInfo[] };
    /** An image, a style or another file that TeX reads changed: compile again. */
    filesChanged: void;
    /** The cursor moved in the source. */
    sourceSelection: { range: TextRange };
    settings: SlideEditorSettings;
    /** A command of the host asks for a dialog of the page. Sent after `open`. */
    showDialog: { dialog: 'export' | 'present' };
  };
}
