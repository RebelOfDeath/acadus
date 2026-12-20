package com.jetbrains.acadus.engine

import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import java.io.File

/**
 * Single source of truth for whether a directory is an "Acadus-enabled" project — one that has
 * been scaffolded via [ProjectScaffolder] (New Project wizard or the "Initialize Project" convert
 * action). Presence of `.acadus/` is the same signal [ProjectScaffolder] itself creates first and
 * that the startup notification already used to avoid re-prompting.
 */
object AcadusProjectDetector {
    const val MANIFEST = ".acadus/manifest.yaml"

    fun isEnabled(baseDir: File): Boolean = File(baseDir, ".acadus").exists()

    /**
     * Whether [project] declares anything for Acadus to track: it has `.acadus/manifest.yaml`.
     * A bare `.acadus/` is not enough, since the graph cache creates one. Background work (graph
     * rebuilds, staleness passes, refreshes on focus) runs only for these projects.
     */
    fun hasManifest(project: Project): Boolean {
        if (project.isDisposed) return false
        if (project.guessProjectDir()?.findFileByRelativePath(MANIFEST) != null) return true
        return project.basePath?.let { File(it, MANIFEST).isFile } == true
    }
}
