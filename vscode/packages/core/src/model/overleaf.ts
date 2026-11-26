/** A file that differs locally and on Overleaf. Kotlin: `OverleafSyncConflict` in `model/OverleafSyncModel.kt`. */
export interface OverleafSyncConflict {
  path: string;
  localContent: string | null;
  remoteContent: string | null;
}

/** Kotlin: `OverleafSyncResult`. `changedFiles` and `conflicts` default to empty. */
export interface OverleafSyncResult {
  success: boolean;
  changedFiles: string[];
  conflicts: OverleafSyncConflict[];
  error?: string | null;
}
