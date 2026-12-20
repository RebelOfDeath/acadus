import type { Operation } from '../contracts/progress';
import type { AcadusWorkspace } from '../contracts/workspace';
import { KnowledgeBaseError } from '../kb/errors';
import { runCitationCheck } from '../kb/CitationCheck';
import { BibSyncServiceKey } from '../references/BibSyncService';
import { ZoteroAdapterKey } from '../references/ZoteroAdapter';
import { PERSONAL_ZOTERO_LIBRARY, type ZoteroItem, type ZoteroLibrary } from '../model/zotero';
import { relativize, resolveInProject, toolError } from './support';

/** Kotlin: `ZoteroLibraryInfo`. */
export interface ZoteroLibraryInfo {
  id: string;
  name: string;
  isGroup: boolean;
}

/** Kotlin: `ZoteroLibraries`. */
export interface ZoteroLibraries {
  libraries: ZoteroLibraryInfo[];
}

/** Kotlin: `ZoteroItemInfo`. */
export interface ZoteroItemInfo {
  key: string;
  itemType: string;
  title: string;
  creators: string;
  date: string;
  doi: string;
  libraryId: string;
  link: string;
}

/** Kotlin: `ZoteroItems`. */
export interface ZoteroItems {
  items: ZoteroItemInfo[];
  truncated: boolean;
}

/** Kotlin: `ZoteroCollectionInfo`. */
export interface ZoteroCollectionInfo {
  key: string;
  name: string;
  parentKey: string | null;
}

/** Kotlin: `ZoteroCollections`. */
export interface ZoteroCollections {
  libraryId: string;
  collections: ZoteroCollectionInfo[];
}

/** Kotlin: `ReferenceOutcome`. */
export interface ReferenceOutcome {
  subject: string;
  success: boolean;
  message: string;
  needsConflictResolution: boolean;
}

/** Kotlin: `ReferenceOutcomes`. */
export interface ReferenceOutcomes {
  outcomes: ReferenceOutcome[];
  bibliographyDeclared: boolean;
}

/** Kotlin: `TrackedReferenceInfo`. */
export interface TrackedReferenceInfo {
  citeKey: string;
  zoteroKey: string;
  library: string;
}

/** Kotlin: `BibConflictInfo`. */
export interface BibConflictInfo {
  citeKey: string;
  /** `deleted_externally` or `modified_externally`. */
  kind: string;
  trackedText: string;
  currentText: string | null;
}

/** Kotlin: `BibliographyReport`. */
export interface BibliographyReport {
  bibliographyFiles: string[];
  bibliographyDeclared: boolean;
  tracked: TrackedReferenceInfo[];
  conflicts: BibConflictInfo[];
}

/** Kotlin: `BibResolution`. */
export interface BibResolution {
  citeKey: string;
  /** keep_current, restore_tracked, remove, or custom (with content). */
  action: string;
  content?: string | null;
}

/**
 * What `acadus-kb cite-check --json` printed, unchanged: `status` ("success" or "issues"), the `file` that was
 * checked, whether the run was `offline`, the `knowledge_base` it also looked in, the `summary` counts, and one
 * of `entries` per bibliography entry. Kotlin: `CitationCheckResult`.
 */
export interface CitationCheckResult {
  status: string;
  file: string | null;
  offline: boolean;
  knowledge_base: string | null;
  summary: unknown;
  entries: unknown;
}

/** Zotero browsing, and the tracked `.bib` file, as in the Zotero tab. Kotlin: `ReferencesOps`. */
export class ReferencesOps {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get zotero() {
    return this.workspace.get(ZoteroAdapterKey);
  }

  private get bib() {
    return this.workspace.get(BibSyncServiceKey);
  }

  async libraries(): Promise<ZoteroLibraries> {
    const libraries = await this.zotero.fetchLibraries();
    return { libraries: libraries.map((l) => ({ id: l.id, name: l.name, isGroup: l.isGroup })) };
  }

  async search(query: string, libraryId: string, limit: number): Promise<ZoteroItems> {
    const library = await this.library(libraryId);
    const result = await this.zotero.searchItems(library, query, clamp(limit, 1, 100));
    if (result.error) toolError(`Zotero search failed: ${result.error}`);
    return { items: result.items.map((item) => this.info(item)), truncated: false };
  }

  async collections(libraryId: string): Promise<ZoteroCollections> {
    const library = await this.library(libraryId);
    const collections = await this.zotero.fetchCollections(library);
    return {
      libraryId: library.id,
      collections: collections.map((c) => ({ key: c.key, name: c.name, parentKey: c.parentKey })),
    };
  }

  async collectionItems(libraryId: string, collectionKey: string): Promise<ZoteroItems> {
    const result = await this.zotero.fetchCollectionItems(
      await this.library(libraryId),
      collectionKey,
    );
    if (result.error) toolError(`Could not list collection '${collectionKey}': ${result.error}`);
    return { items: result.items.map((item) => this.info(item)), truncated: result.truncated };
  }

  async addReferences(itemKeys: readonly string[], libraryId: string): Promise<ReferenceOutcomes> {
    if (itemKeys.length === 0) toolError('Pass at least one Zotero item key.');
    const library = await this.library(libraryId);
    // Adding only needs the key and the library; the title is only used in outcome messages.
    const items: ZoteroItem[] = itemKeys.map((key) => ({
      key,
      itemType: '',
      title: key,
      creatorSummary: '',
      date: '',
      doi: '',
      library,
    }));
    const outcomes = await this.bib.addReferences(items);
    return {
      outcomes: outcomes.map((outcome, index) => ({
        subject: itemKeys[index] ?? '',
        success: outcome.success,
        message: outcome.message,
        needsConflictResolution: outcome.needsConflictResolution,
      })),
      bibliographyDeclared: await this.bib.isBibliographyDeclared(),
    };
  }

  async removeReference(citeKey: string, force: boolean): Promise<ReferenceOutcomes> {
    const outcome = await this.bib.removeReference(citeKey, force);
    return {
      outcomes: [
        {
          subject: citeKey,
          success: outcome.success,
          message: outcome.message,
          needsConflictResolution: outcome.needsConflictResolution,
        },
      ],
      bibliographyDeclared: await this.bib.isBibliographyDeclared(),
    };
  }

  async bibliography(): Promise<BibliographyReport> {
    const files = await this.bib.bibliographyFiles();
    return {
      bibliographyFiles: await Promise.all(files.map((file) => relativize(this.workspace, file))),
      bibliographyDeclared: await this.bib.isBibliographyDeclared(),
      tracked: (await this.bib.trackedReferences()).map((r) => ({
        citeKey: r.citeKey,
        zoteroKey: r.zoteroKey,
        library: r.libraryName ?? 'My Library',
      })),
      conflicts: (await this.bib.detectConflicts()).map((c) => ({
        citeKey: c.citeKey,
        kind: c.kind === 'DELETED_EXTERNALLY' ? 'deleted_externally' : 'modified_externally',
        trackedText: c.trackedText,
        currentText: c.currentText,
      })),
    };
  }

  async resolveConflicts(resolutions: readonly BibResolution[]): Promise<BibliographyReport> {
    const conflicts = new Map((await this.bib.detectConflicts()).map((c) => [c.citeKey, c]));
    const results = new Map<string, string | null>();
    for (const resolution of resolutions) {
      const conflict =
        conflicts.get(resolution.citeKey) ??
        toolError(
          `'${resolution.citeKey}' has no conflict; acadus_bib_status lists the current ones.`,
        );
      switch (resolution.action.toLowerCase()) {
        // Keeping an external deletion means untracking the entry.
        case 'keep_current':
          results.set(resolution.citeKey, conflict.currentText);
          break;
        case 'restore_tracked':
          results.set(resolution.citeKey, conflict.trackedText);
          break;
        case 'remove':
          results.set(resolution.citeKey, null);
          break;
        case 'custom':
          results.set(
            resolution.citeKey,
            resolution.content ??
              toolError(`Resolution 'custom' for '${resolution.citeKey}' needs content.`),
          );
          break;
        default:
          toolError(
            `Unknown action '${resolution.action}'. Use keep_current, restore_tracked, remove or custom.`,
          );
      }
    }
    await this.bib.applyConflictResolutions(results);
    return await this.bibliography();
  }

  /** The Check Citations command's run, with the report as acadus-kb printed it. Looks in `bibPath` (project-relative) or the manuscript's bibliography. */
  async checkCitations(
    bibPath: string | null,
    offline: boolean,
    only: readonly string[],
    operation: Operation,
  ): Promise<CitationCheckResult> {
    const bib =
      bibPath !== null && bibPath.trim() !== ''
        ? await resolveInProject(this.workspace, bibPath)
        : undefined;
    let report;
    try {
      ({ report } = await runCitationCheck(
        this.workspace,
        {
          ...(bib !== undefined ? { bib } : {}),
          offline,
          only: only.filter((key) => key.trim() !== ''),
        },
        operation,
      ));
    } catch (error) {
      if (error instanceof KnowledgeBaseError) toolError(error.message);
      throw error;
    }
    const raw = report.raw;
    return {
      status: report.status,
      file: typeof raw['file'] === 'string' ? raw['file'] : null,
      offline: report.offline,
      knowledge_base: typeof raw['knowledge_base'] === 'string' ? raw['knowledge_base'] : null,
      summary: raw['summary'],
      entries: raw['entries'],
    };
  }

  private async library(libraryId: string): Promise<ZoteroLibrary> {
    if (libraryId.trim() === '' || libraryId === '0') return PERSONAL_ZOTERO_LIBRARY;
    const found = (await this.zotero.fetchLibraries()).find((l) => l.id === libraryId);
    return found ?? { id: libraryId, name: `Group ${libraryId}`, isGroup: true };
  }

  private info(item: ZoteroItem): ZoteroItemInfo {
    return {
      key: item.key,
      itemType: item.itemType,
      title: item.title,
      creators: item.creatorSummary,
      date: item.date,
      doi: item.doi,
      libraryId: item.library.id,
      link: this.zotero.itemLink(item.library, item.key),
    };
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
