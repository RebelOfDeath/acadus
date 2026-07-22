package com.jetbrains.acadus.engine

import java.io.File

/**
 * Single source of truth for whether a directory is an "Acadus-enabled" project — one that has
 * been scaffolded via [ProjectScaffolder] (New Project wizard or the "Initialize Project" convert
 * action). Presence of `.acadus/` is the same signal [ProjectScaffolder] itself creates first and
 * that the startup notification already used to avoid re-prompting.
 */
object AcadusProjectDetector {
    fun isEnabled(baseDir: File): Boolean = File(baseDir, ".acadus").exists()
}
