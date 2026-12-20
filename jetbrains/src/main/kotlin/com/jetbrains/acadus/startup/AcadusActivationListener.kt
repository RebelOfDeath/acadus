package com.jetbrains.acadus.startup

import com.intellij.openapi.application.ApplicationActivationListener
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.ProjectManager
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VfsUtil
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.wm.IdeFrame
import com.jetbrains.acadus.engine.AcadusProjectDetector
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.runformat.InputsHash

/**
 * S4: On IDE frame focus, refresh the folders the provenance graph reads and writes. This closes
 * the "back from the cluster" hole where files changed on disk without a VFS event during the
 * IDE's absence. The refresh is asynchronous; the changes it finds reach [AcadusVfsListener],
 * which recomputes the producers they affect, so nothing here hashes.
 *
 * Only projects with a manifest are refreshed, and only the folders of declared inputs and
 * artifacts: the project root is never refreshed recursively, since that walks every file
 * (virtualenvs, build output) on each focus.
 */
class AcadusActivationListener : ApplicationActivationListener {

    override fun applicationActivated(ideFrame: IdeFrame) {
        ApplicationManager.getApplication().executeOnPooledThread {
            for (project in ProjectManager.getInstance().openProjects) {
                if (project.isDisposed || !AcadusProjectDetector.hasManifest(project)) continue
                refreshDeclaredFolders(project)
            }
        }
    }

    private fun refreshDeclaredFolders(project: Project) {
        val basePath = project.basePath ?: return
        val baseDir = LocalFileSystem.getInstance().findFileByPath(basePath) ?: return
        val graph = project.service<ProvenanceGraphService>().graph()

        // Folders whose own children are what matters (artifact and input-file parents), and
        // folders named as inputs or as the fixed prefix of a glob, whose whole subtree is read.
        val shallow = linkedSetOf(baseDir)
        val deep = linkedSetOf<VirtualFile>()
        baseDir.findFileByRelativePath(".acadus")?.let { shallow.add(it) }
        for (producer in graph.producers) {
            for (artifact in producer.artifacts) {
                val dir = baseDir.findFileByRelativePath(artifact.path.substringBeforeLast('/', ""))
                if (dir != null && dir.isDirectory) shallow.add(dir)
            }
            for (input in producer.inputs + producer.script) {
                if (input.isEmpty()) continue
                if (InputsHash.isGlob(input)) {
                    val prefix = input.substringBefore('*').substringBefore('?').substringBefore('[').substringBeforeLast('/', "")
                    if (prefix.isNotEmpty()) baseDir.findFileByRelativePath(prefix)?.let { deep.add(it) }
                    continue
                }
                val f = baseDir.findFileByRelativePath(input) ?: continue
                if (f.isDirectory) deep.add(f) else f.parent?.let { shallow.add(it) }
            }
        }
        if (project.isDisposed) return
        VfsUtil.markDirtyAndRefresh(true, false, true, *shallow.toTypedArray())
        if (deep.isNotEmpty()) VfsUtil.markDirtyAndRefresh(true, true, true, *deep.toTypedArray())
    }
}
