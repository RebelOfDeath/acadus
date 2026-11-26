import path from 'node:path';
import {
  type AcadusWorkspace,
  type ReviewRequest,
  type ReviewResult,
  serviceKey,
} from '../contracts';
import type { BibConflict, BibSyncOutcome, TrackedReference, ZoteroItem } from '../model/zotero';
import { type TrackedReferenceFile, zoteroReferencesFileSchema } from '../schemas';
import { insertBibEntry, parseBibEntries, removeBibEntry, replaceBibEntry } from './BibFileParser';
import { declaredBibFiles, isBibFileDeclared } from './LaTeXBibliographyCheck';
import {
  FallbackManuscriptLatex,
  type ManuscriptLatex,
  ManuscriptLatexKey,
} from './ManuscriptLatex';
import { ZoteroAdapterKey } from './ZoteroAdapter';

const TRACKED_FILE = '.acadus/zotero-references.json';

export interface BibSyncOptions {
  /** The BibTeX export for an item. Default: the Zotero adapter's. Tests replace it. */
  fetchBibTex?: (item: ZoteroItem) => Promise<string | null>;
  /** Root document and includes. Default: the LaTeX engine's if registered, else a small fallback. */
  latex?: ManuscriptLatex;
}

interface AddAttempt {
  outcome: BibSyncOutcome;
  bibText: string;
  tracked: TrackedReferenceFile[];
}

const LIBRARY_DEFAULTS = { libraryId: '0', libraryIsGroup: false, libraryName: 'My Library' };

/** The sidecar the way the Kotlin plugin writes it: 4-space pretty print, default library fields left out, no trailing newline. */
function encodeTracked(refs: readonly TrackedReferenceFile[]): string {
  return JSON.stringify(
    refs.map((ref) => {
      const {
        zoteroKey,
        citeKey,
        lastSyncedEntryText,
        libraryId,
        libraryIsGroup,
        libraryName,
        ...extras
      } = ref;
      return {
        zoteroKey,
        citeKey,
        lastSyncedEntryText,
        ...(libraryId !== LIBRARY_DEFAULTS.libraryId ? { libraryId } : {}),
        ...(libraryIsGroup !== LIBRARY_DEFAULTS.libraryIsGroup ? { libraryIsGroup } : {}),
        ...(libraryName !== LIBRARY_DEFAULTS.libraryName ? { libraryName } : {}),
        ...extras,
      };
    }),
    null,
    4,
  );
}

function conflictLabel(conflict: BibConflict): string {
  return `${conflict.citeKey} (${conflict.kind === 'DELETED_EXTERNALLY' ? 'deleted' : 'modified'})`;
}

/**
 * Adds the Zotero items the user picks to the project's `.bib` file without touching entries it did not
 * write, and notices when that file changed underneath it (a hand edit, an Overleaf pull, a teammate's
 * commit), so such changes go through review instead of being overwritten or silently kept while Acadus's
 * own record goes stale. Kotlin: `BibSyncService`.
 *
 * The `.bib` file is read and written as the bytes on disk (no line-ending conversion), so entries Acadus did
 * not write, and CRLF inside them, survive untouched. Changes run one at a time.
 */
export class BibSyncService {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly options: BibSyncOptions = {},
  ) {}

  private get fs() {
    return this.workspace.platform.fs;
  }

  private latex(): ManuscriptLatex {
    this.fallback ??= new FallbackManuscriptLatex(this.workspace);
    return this.options.latex ?? this.workspace.tryGet(ManuscriptLatexKey) ?? this.fallback;
  }
  private fallback: ManuscriptLatex | undefined;

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async fetchBibTexFor(item: ZoteroItem): Promise<string | null> {
    if (this.options.fetchBibTex) return await this.options.fetchBibTex(item);
    return await this.workspace.get(ZoteroAdapterKey).fetchBibTex(item.library, item.key);
  }

  /**
   * The folder the `.bib` file lives in: the root document's folder when one resolves (`\bibliography{}`
   * paths are relative to it and latexmk runs there), else the manuscript root, else the project root.
   */
  private async manuscriptDir(): Promise<string> {
    const root = await this.latex().findRootDocument();
    if (root !== undefined) return path.dirname(root);
    const manuscriptRoot = this.workspace.platform.settings.get('acadus.manuscript.root');
    return manuscriptRoot.trim() !== ''
      ? path.join(this.workspace.root, manuscriptRoot)
      : this.workspace.root;
  }

  /** The absolute path of the `.bib` file Acadus adds to. */
  async bibFilePath(): Promise<string> {
    const configured = this.workspace.platform.settings.get('acadus.zotero.bibPath');
    return path.join(
      await this.manuscriptDir(),
      configured.trim() === '' ? 'references.bib' : configured,
    );
  }

  /** The text of the root document and everything it includes. Empty when no root document resolves. */
  private async manuscriptSources(): Promise<string[]> {
    const latex = this.latex();
    const root = await latex.findRootDocument();
    if (root === undefined) return [];
    const sources: string[] = [];
    for (const file of await latex.resolveIncludedFiles(root)) {
      try {
        sources.push(await this.workspace.platform.documents.readText(file));
      } catch {
        sources.push('');
      }
    }
    return sources;
  }

  /**
   * Whether the manuscript references the `.bib` file, so LaTeX renders the bibliography. Undetermined cases
   * (no root document yet) read as true, to avoid a warning before there is anything to warn about.
   */
  async isBibliographyDeclared(): Promise<boolean> {
    const sources = await this.manuscriptSources();
    if (sources.length === 0) return true;
    return isBibFileDeclared(sources, path.basename(await this.bibFilePath()));
  }

  /**
   * The `.bib` files the manuscript declares that exist on disk, resolved against the root document's folder,
   * in declaration order; else the Zotero `.bib` file if it exists; else none.
   */
  async bibliographyFiles(): Promise<string[]> {
    const dir = await this.manuscriptDir();
    const declared: string[] = [];
    for (const name of declaredBibFiles(await this.manuscriptSources())) {
      const file = path.isAbsolute(name) ? name : path.join(dir, name);
      if ((await this.fs.stat(file))?.type === 'file') declared.push(file);
    }
    if (declared.length > 0) return declared;
    const fallback = await this.bibFilePath();
    return (await this.fs.stat(fallback))?.type === 'file' ? [fallback] : [];
  }

  // -------------------------------------------------------------------------------- the sidecar

  private trackedPath(): string {
    return this.workspace.resolve(TRACKED_FILE);
  }

  /**
   * The references Acadus tracks, from `.acadus/zotero-references.json`. A missing file or one that is not
   * a JSON array of references reads as empty. Fields this version does not know are kept (REF-11).
   */
  async trackedReferences(): Promise<TrackedReference[]> {
    return await this.readTracked();
  }

  private async readTracked(): Promise<TrackedReferenceFile[]> {
    let text: string;
    try {
      text = await this.fs.readText(this.trackedPath());
    } catch {
      return [];
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return [];
    }
    const parsed = zoteroReferencesFileSchema.safeParse(json);
    return parsed.success ? parsed.data : [];
  }

  private async saveTracked(refs: readonly TrackedReferenceFile[]): Promise<void> {
    await this.fs.writeFileAtomic(this.trackedPath(), encodeTracked(refs));
  }

  private async readBibText(): Promise<string> {
    try {
      return await this.fs.readText(await this.bibFilePath());
    } catch {
      return '';
    }
  }

  private async writeBibText(text: string): Promise<void> {
    await this.fs.writeFile(await this.bibFilePath(), text);
  }

  // -------------------------------------------------------------------------------------- adding

  private async tryAddReference(
    item: ZoteroItem,
    bibText: string,
    tracked: TrackedReferenceFile[],
    bibName: string,
  ): Promise<AddAttempt> {
    if (tracked.some((t) => t.zoteroKey === item.key)) {
      return {
        outcome: {
          success: true,
          message: `${item.title} is already tracked.`,
          needsConflictResolution: false,
        },
        bibText,
        tracked,
      };
    }

    const fetched = await this.fetchBibTexFor(item);
    if (fetched === null) {
      return {
        outcome: {
          success: false,
          message: `Could not fetch a BibTeX export for ${item.title} from Zotero.`,
          needsConflictResolution: false,
        },
        bibText,
        tracked,
      };
    }

    const newEntry = parseBibEntries(fetched)[0];
    if (!newEntry) {
      return {
        outcome: {
          success: false,
          message: `Zotero returned an empty or unparseable BibTeX entry for ${item.title}.`,
          needsConflictResolution: false,
        },
        bibText,
        tracked,
      };
    }

    if (parseBibEntries(bibText).some((e) => e.citeKey === newEntry.citeKey)) {
      return {
        outcome: {
          success: false,
          message:
            `Citation key '${newEntry.citeKey}' already exists in ${bibName} and isn't tracked by Acadus. ` +
            'Resolve the key collision in Zotero (or the .bib file) before adding this item.',
          needsConflictResolution: false,
        },
        bibText,
        tracked,
      };
    }

    return {
      outcome: {
        success: true,
        message: `Added ${newEntry.citeKey} to ${bibName}.`,
        needsConflictResolution: false,
      },
      bibText: insertBibEntry(bibText, newEntry.rawText),
      tracked: [
        ...tracked,
        {
          zoteroKey: item.key,
          citeKey: newEntry.citeKey,
          lastSyncedEntryText: newEntry.rawText,
          libraryId: item.library.id,
          libraryIsGroup: item.library.isGroup,
          libraryName: item.library.name,
        },
      ],
    };
  }

  /** Fetch `item`'s BibTeX from Zotero, append it to the `.bib` file and track it. */
  async addReference(item: ZoteroItem): Promise<BibSyncOutcome> {
    const outcomes = await this.addReferences([item]);
    return outcomes[0] as BibSyncOutcome;
  }

  /**
   * Add every item, for example a whole collection, and write the `.bib` file and the sidecar once at the
   * end, only if at least one add succeeded. The outcomes come back in the order of `items`, so the caller
   * can report each one (added, already tracked, or failed with the reason).
   */
  addReferences(items: readonly ZoteroItem[]): Promise<BibSyncOutcome[]> {
    return this.exclusive(async () => {
      const bibName = path.basename(await this.bibFilePath());
      let bibText = await this.readBibText();
      let tracked = await this.readTracked();
      let changed = false;
      const outcomes: BibSyncOutcome[] = [];
      for (const item of items) {
        const attempt = await this.tryAddReference(item, bibText, tracked, bibName);
        if (attempt.outcome.success) {
          bibText = attempt.bibText;
          tracked = attempt.tracked;
          changed = true;
        }
        outcomes.push(attempt.outcome);
      }
      if (changed) {
        await this.writeBibText(bibText);
        await this.saveTracked(tracked);
      }
      return outcomes;
    });
  }

  // ------------------------------------------------------------------------------------ removing

  /**
   * Remove a tracked reference. When the `.bib` entry differs from what Acadus last wrote, nothing is
   * deleted and the outcome says a conflict has to be resolved first, unless `force` is set (after the user
   * confirmed).
   */
  removeReference(citeKey: string, force = false): Promise<BibSyncOutcome> {
    return this.exclusive(async () => {
      const tracked = await this.readTracked();
      const reference = tracked.find((t) => t.citeKey === citeKey);
      if (!reference) {
        return {
          success: false,
          message: `'${citeKey}' is not tracked by Acadus.`,
          needsConflictResolution: false,
        };
      }

      const currentText = await this.readBibText();
      const currentEntry = parseBibEntries(currentText).find((e) => e.citeKey === citeKey);
      if (
        !force &&
        currentEntry !== undefined &&
        currentEntry.rawText !== reference.lastSyncedEntryText
      ) {
        return {
          success: false,
          message: `'${citeKey}' was edited outside Acadus. Resolve the conflict before removing it.`,
          needsConflictResolution: true,
        };
      }

      if (currentEntry !== undefined) await this.writeBibText(removeBibEntry(currentText, citeKey));
      await this.saveTracked(tracked.filter((t) => t.citeKey !== citeKey));
      return {
        success: true,
        message: `Removed ${citeKey} from ${path.basename(await this.bibFilePath())}.`,
        needsConflictResolution: false,
      };
    });
  }

  // ----------------------------------------------------------------------------------- conflicts

  /**
   * Compare every tracked reference with the `.bib` entry of that cite key: a missing entry is
   * `DELETED_EXTERNALLY`, a different raw text is `MODIFIED_EXTERNALLY` (exact comparison, so a whitespace
   * or CRLF change counts), an equal one is no conflict. With duplicate cite keys in the file the last entry
   * is the one compared, as in the Kotlin code.
   */
  async detectConflicts(): Promise<BibConflict[]> {
    const current = new Map(parseBibEntries(await this.readBibText()).map((e) => [e.citeKey, e]));
    const conflicts: BibConflict[] = [];
    for (const reference of await this.readTracked()) {
      const entry = current.get(reference.citeKey);
      if (entry === undefined) {
        conflicts.push({
          citeKey: reference.citeKey,
          kind: 'DELETED_EXTERNALLY',
          trackedText: reference.lastSyncedEntryText,
          currentText: null,
        });
      } else if (entry.rawText !== reference.lastSyncedEntryText) {
        conflicts.push({
          citeKey: reference.citeKey,
          kind: 'MODIFIED_EXTERNALLY',
          trackedText: reference.lastSyncedEntryText,
          currentText: entry.rawText,
        });
      }
    }
    return conflicts;
  }

  /**
   * Apply resolutions keyed by cite key. A text replaces the entry in place, or is inserted at the end when
   * the entry is gone, and becomes the tracked text (trimmed). `null` removes the entry if it is still there
   * and stops tracking it. The `.bib` file and the sidecar are each written once at the end, even when
   * nothing changed.
   */
  applyConflictResolutions(
    resolutions: ReadonlyMap<string, string | null> | Readonly<Record<string, string | null>>,
  ): Promise<void> {
    const entries: [string, string | null][] =
      resolutions instanceof Map
        ? Array.from((resolutions as ReadonlyMap<string, string | null>).entries())
        : Object.entries(resolutions as Record<string, string | null>);
    return this.exclusive(async () => {
      let bibText = await this.readBibText();
      let tracked = await this.readTracked();
      for (const [citeKey, finalText] of entries) {
        const stillPresent = parseBibEntries(bibText).some((e) => e.citeKey === citeKey);
        if (finalText === null) {
          if (stillPresent) bibText = removeBibEntry(bibText, citeKey);
          tracked = tracked.filter((t) => t.citeKey !== citeKey);
        } else {
          bibText = stillPresent
            ? replaceBibEntry(bibText, citeKey, finalText)
            : insertBibEntry(bibText, finalText);
          const index = tracked.findIndex((t) => t.citeKey === citeKey);
          if (index >= 0) {
            tracked = tracked.map((t, i) =>
              i === index ? { ...t, lastSyncedEntryText: finalText.trim() } : t,
            );
          }
        }
      }
      await this.writeBibText(bibText);
      await this.saveTracked(tracked);
    });
  }

  /**
   * The review for conflicts: one file per conflicting entry, labelled `<key> (deleted)` or
   * `<key> (modified)`, with the text in the file now as `current` (`null` when deleted) and the text Acadus
   * wrote as `incoming`. Accepting a change restores the entry as Acadus wrote it. Kotlin: the
   * `DiffCandidate`s of `ZoteroReferencesPanel`.
   */
  static conflictReview(conflicts: readonly BibConflict[]): ReviewRequest {
    return {
      title: 'Resolve .bib conflicts',
      summary:
        'These entries were changed in the .bib file after Acadus added them. Accept a change to restore ' +
        'the entry as Acadus wrote it; keep the current text to keep the edit; keeping a deleted entry deleted stops tracking it.',
      files: conflicts.map((c) => ({
        path: conflictLabel(c),
        current: c.currentText,
        incoming: c.trackedText,
      })),
    };
  }

  /** The resolutions a finished review stands for, keyed by cite key. */
  static resolutionsFromReview(
    conflicts: readonly BibConflict[],
    result: ReviewResult,
  ): Map<string, string | null> {
    const byLabel = new Map(conflicts.map((c) => [conflictLabel(c), c.citeKey]));
    const resolutions = new Map<string, string | null>();
    for (const file of result.files) {
      const citeKey = byLabel.get(file.path);
      if (citeKey !== undefined) resolutions.set(citeKey, file.content);
    }
    return resolutions;
  }

  /**
   * Detect conflicts, show the review and apply the answer. Returns the number of conflicts resolved, or
   * `undefined` when the user discarded the review (nothing changes).
   */
  async reviewConflicts(): Promise<number | undefined> {
    const conflicts = await this.detectConflicts();
    if (conflicts.length === 0) return 0;
    const result = await this.workspace.platform.prompts.review(
      BibSyncService.conflictReview(conflicts),
    );
    if (result === undefined) return undefined;
    const resolutions = BibSyncService.resolutionsFromReview(conflicts, result);
    await this.applyConflictResolutions(resolutions);
    return resolutions.size;
  }
}

export const BibSyncServiceKey = serviceKey<BibSyncService>('acadus.references.bibSync');
