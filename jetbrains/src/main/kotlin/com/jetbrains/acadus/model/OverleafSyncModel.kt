package com.jetbrains.acadus.model

data class OverleafSyncConflict(
    val path: String,
    val localContent: String?,
    val remoteContent: String?
)

data class OverleafSyncResult(
    val success: Boolean,
    val changedFiles: List<String> = emptyList(),
    val conflicts: List<OverleafSyncConflict> = emptyList(),
    val error: String? = null
)
