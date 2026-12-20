/** A file that differs locally and on Overleaf. Kotlin: `OverleafSyncConflict` in `model/OverleafSyncModel.kt`. */
export interface OverleafSyncConflict {
  path: string;
  /** The local text. `null` when there is no local file, and for a binary conflict (see `binary`). */
  localContent: string | null;
  /** The Overleaf text. `null` when Overleaf has no such file, and for a binary conflict. */
  remoteContent: string | null;
  /**
   * Set (to `true`) only when either side is a binary file (OVL-10). Binary files are never decoded as text:
   * the contents above are `null`, the sizes below say which side exists, and the resolution is a choice of
   * one whole side (`{ choose: 'local' | 'remote' }`), not an edited text.
   */
  binary?: boolean;
  /** Binary conflicts only: the size of the local file in bytes, `null` when it does not exist. */
  localSize?: number | null;
  /** Binary conflicts only: the size of the Overleaf file in bytes, `null` when it does not exist. */
  remoteSize?: number | null;
  /**
   * Binary conflicts only: where the Overleaf bytes were saved next to the local file (relative to the sync
   * root, as `<name>.overleaf.<ext>`), so both versions stay on disk until the conflict is resolved.
   */
  remoteCopy?: string;
}

/** The resolution of a binary conflict: keep the local file as it is, or replace it with the Overleaf bytes. */
export interface ConflictChoice {
  choose: 'local' | 'remote';
}

/** Kotlin: `OverleafSyncResult`. `changedFiles` and `conflicts` default to empty. */
export interface OverleafSyncResult {
  success: boolean;
  changedFiles: string[];
  conflicts: OverleafSyncConflict[];
  error?: string | null;
}
