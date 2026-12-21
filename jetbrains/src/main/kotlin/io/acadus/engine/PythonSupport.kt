package io.acadus.engine

import com.intellij.openapi.extensions.ExtensionPointName
import com.intellij.openapi.module.Module
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.psi.PsiElement
import io.acadus.model.ArtifactKind

/** A call in a script that writes an output file, with the kind and id Acadus suggests for it. */
data class ArtifactCandidate(
    val kind: ArtifactKind,
    /** The path as the script writes it. */
    val path: String,
    /** Derived from the file name stem. */
    val suggestedId: String,
    /** 1-based line of the call, when known. */
    val line: Int? = null
)

/**
 * What Acadus takes from the Python plugin: the PSI-based output detector and the Python SDK of a
 * module. The one implementation is registered in `acadus-python.xml`, which the IDE loads only
 * when the Python plugin is installed, so no class that imports `com.jetbrains.python` loads
 * without it. [find] is null in an IDE without Python.
 */
interface PythonSupport {

    /** The output-writing calls in the Python file [file], found by name in the PSI. Runs a read action. */
    fun candidatesInFile(project: Project, file: VirtualFile): List<ArtifactCandidate>

    /** The output-writing call that contains [element], or null. */
    fun candidateAt(element: PsiElement): ArtifactCandidate?

    /** The home path (the interpreter executable) of the Python SDK of [module], or null when it has none. */
    fun sdkHome(module: Module): String?

    companion object {
        val EP_NAME: ExtensionPointName<PythonSupport> = ExtensionPointName.create("io.acadus.pythonSupport")

        fun find(): PythonSupport? = EP_NAME.extensionList.firstOrNull()
    }
}
