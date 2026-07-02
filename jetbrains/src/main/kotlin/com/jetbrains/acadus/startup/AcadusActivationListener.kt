package com.jetbrains.acadus.startup

import com.intellij.openapi.application.ApplicationActivationListener
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.project.ProjectManager
import com.intellij.openapi.vfs.VfsUtil
import com.intellij.openapi.wm.IdeFrame
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector

/**
 * S4: On IDE frame focus, refresh relevant VFS directories then recompute staleness.
 * This closes the "back from the cluster" hole where files changed on disk without
 * a VFS event during the IDE's absence.
 */
class AcadusActivationListener : ApplicationActivationListener {

    override fun applicationActivated(ideFrame: IdeFrame) {
        ApplicationManager.getApplication().executeOnPooledThread {
            for (project in ProjectManager.getInstance().openProjects) {
                if (project.isDisposed) continue
                val graphService = project.service<ProvenanceGraphService>()
                val graph = graphService.graph()

                val basePath = project.basePath ?: continue
                val baseDir = com.intellij.openapi.vfs.LocalFileSystem.getInstance()
                    .findFileByPath(basePath) ?: continue

                // Collect directories to refresh: manuscript root, results/, figures/, inputs.
                val dirsToRefresh = mutableSetOf(baseDir)
                for (producer in graph.producers) {
                    for (artifact in producer.artifacts) {
                        val dir = baseDir.findFileByRelativePath(
                            artifact.path.substringBeforeLast('/')
                        )
                        if (dir != null) dirsToRefresh.add(dir)
                    }
                    for (input in producer.inputs) {
                        if (!input.any { it == '*' || it == '?' || it == '[' }) {
                            val f = baseDir.findFileByRelativePath(input)
                            if (f != null) dirsToRefresh.add(if (f.isDirectory) f else f.parent ?: continue)
                        }
                    }
                }

                VfsUtil.markDirtyAndRefresh(false, true, true, *dirsToRefresh.toTypedArray())

                if (!project.isDisposed) {
                    project.service<StalenessDetector>().recomputeAll()
                }
            }
        }
    }
}
