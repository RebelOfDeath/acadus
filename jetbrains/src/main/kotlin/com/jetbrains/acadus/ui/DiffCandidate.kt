package com.jetbrains.acadus.ui

/**
 * One file that differs between "current" (what's on disk / local) and "incoming" (an Overleaf
 * pull, or a template migration's reconciled shadow copy) — the shared unit [PartialAcceptDiffDialog]
 * operates on regardless of which pipeline produced it.
 */
data class DiffCandidate(
    val path: String,
    /** Null means the file doesn't exist locally yet — incoming is adding it. */
    val currentContent: String?,
    /** Null means incoming no longer has this file — accepting means deleting it locally. */
    val incomingContent: String?
)
