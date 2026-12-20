package io.acadus.model

/**
 * A file that changed both here and on Overleaf. For a text file the two contents are set. For a
 * binary file ([binary]) neither is: it is never decoded as text, the sizes say which side exists,
 * and the Overleaf bytes are saved next to the local file as [remoteCopy] until the user decides.
 */
data class OverleafSyncConflict(
    val path: String,
    val localContent: String?,
    val remoteContent: String?,
    val binary: Boolean = false,
    val localSize: Long? = null,
    val remoteSize: Long? = null,
    /** Path of the saved Overleaf bytes, relative to the sync root. */
    val remoteCopy: String? = null
)

data class OverleafSyncResult(
    val success: Boolean,
    val changedFiles: List<String> = emptyList(),
    val conflicts: List<OverleafSyncConflict> = emptyList(),
    val error: String? = null
)
