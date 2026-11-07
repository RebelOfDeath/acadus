package com.jetbrains.acadus.engine.latex

import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.roots.ProjectFileIndex
import com.intellij.openapi.util.SimpleModificationTracker
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileContentChangeEvent
import com.intellij.openapi.vfs.newvfs.events.VFileCreateEvent
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.openapi.vfs.newvfs.events.VFilePropertyChangeEvent

/**
 * The project's `.tex` files, in walk order, found once and kept until a file or folder is
 * created, deleted, moved, or renamed. Root detection, binding parsing, and the PDF preview all
 * ask for this list, so the project is not walked again on every compile, caret move, or rebuild.
 */
@Service(Service.Level.PROJECT)
class TexFiles(private val project: Project) : Disposable {

    private val structure = SimpleModificationTracker()

    @Volatile
    private var cached: Pair<Long, List<VirtualFile>>? = null

    init {
        project.messageBus.connect(this).subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener {
            override fun after(events: List<VFileEvent>) {
                if (events.any(::changesStructure)) structure.incModificationCount()
            }
        })
    }

    /** Changes whenever the list of `.tex` files may have changed; a key for caches built on it. */
    fun structureStamp(): Long = structure.modificationCount

    /** Every `.tex` file under the project root outside the folders [shouldEnter] skips. */
    fun all(): List<VirtualFile> {
        val stamp = structure.modificationCount
        cached?.takeIf { it.first == stamp }?.let { (_, files) -> return files.filter { it.isValid } }
        val files = ReadAction.compute<List<VirtualFile>, RuntimeException> { walk() }
        cached = stamp to files
        return files
    }

    private fun walk(): List<VirtualFile> {
        val baseDir = project.guessProjectDir() ?: return emptyList()
        val index = ProjectFileIndex.getInstance(project)
        val result = mutableListOf<VirtualFile>()
        VfsUtilCore.iterateChildrenRecursively(baseDir, { vf -> vf == baseDir || shouldEnter(vf, index) }) { vf ->
            if (!vf.isDirectory && vf.extension?.lowercase() == "tex") result.add(vf)
            true
        }
        return result
    }

    override fun dispose() {}

    companion object {
        fun getInstance(project: Project): TexFiles = project.service()

        private val SKIPPED_FOLDERS = setOf("node_modules", "__pycache__", "site-packages")

        /**
         * Whether a walk for manuscript or project files should enter [file]: not hidden, not
         * excluded in the IDE, not `node_modules`, and not a virtualenv (a folder with a
         * `pyvenv.cfg`). Call inside a read action.
         */
        fun shouldEnter(file: VirtualFile, index: ProjectFileIndex): Boolean {
            if (file.name.startsWith(".")) return false
            if (!file.isDirectory) return true
            if (file.name in SKIPPED_FOLDERS) return false
            if (index.isExcluded(file)) return false
            return file.findChild("pyvenv.cfg") == null
        }

        /** A `.tex` file or a folder appeared, went, moved, or was renamed; other events leave the list as it is. */
        private fun changesStructure(event: VFileEvent): Boolean = when (event) {
            is VFileContentChangeEvent -> false
            is VFilePropertyChangeEvent -> event.propertyName == VirtualFile.PROP_NAME
            is VFileCreateEvent -> event.isDirectory || event.path.endsWith(".tex", ignoreCase = true)
            else -> event.file.let { it == null || it.isDirectory || it.name.endsWith(".tex", ignoreCase = true) }
        }
    }
}
