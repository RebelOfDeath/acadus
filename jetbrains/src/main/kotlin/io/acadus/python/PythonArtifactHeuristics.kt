package io.acadus.python

import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.module.Module
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.psi.PsiDocumentManager
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiManager
import com.intellij.psi.util.PsiTreeUtil
import com.jetbrains.python.psi.PyCallExpression
import com.jetbrains.python.psi.PyFile
import com.jetbrains.python.psi.PyReferenceExpression
import com.jetbrains.python.psi.PyStringLiteralExpression
import com.jetbrains.python.sdk.PythonSdkUtil
import io.acadus.engine.ArtifactCandidate
import io.acadus.engine.PythonSupport
import io.acadus.model.ArtifactKind

/**
 * Heuristics for finding artifact-producing calls in Python PSI.
 * Used by [io.acadus.intention.DeclareArtifactIntention] (single call), Register Producer and
 * `acadus_detect_artifacts` (whole file), the last two through [PythonSupport].
 *
 * Name-based detection only, no type inference, so it is safe in dumb mode.
 *
 * This file and [PythonSupportImpl] are the only ones that import `com.jetbrains.python`.
 * They load through `acadus-python.xml`.
 */
object PythonArtifactHeuristics {

    // Callee names that produce figure artifacts.
    private val FIGURE_CALLEE_NAMES = setOf(
        "savefig", "write_image", "imsave", "imwrite", "save"
    )

    // Callee names that produce value/data artifacts.
    private val VALUE_CALLEE_NAMES = setOf(
        "dump", "dumps", "to_json", "to_csv", "write_text", "write", "savetxt"
    )

    // Extensions for figure artifacts.
    private val FIGURE_EXTENSIONS = setOf("png", "svg", "pdf", "jpg", "jpeg")

    // Extensions for value artifacts.
    private val VALUE_EXTENSIONS = setOf("json", "csv", "tsv", "txt")

    /** Detect the candidate at or above [element] (for the intention). */
    fun candidateAt(element: PsiElement): ArtifactCandidate? {
        val call = PsiTreeUtil.getParentOfType(element, PyCallExpression::class.java) ?: return null
        return fromCall(call)
    }

    /** Scan an entire Python file for all artifact-producing calls. */
    fun candidatesInFile(pyFile: PyFile): List<ArtifactCandidate> {
        val document = PsiDocumentManager.getInstance(pyFile.project).getDocument(pyFile)
        return PsiTreeUtil.findChildrenOfType(pyFile, PyCallExpression::class.java)
            .mapNotNull { call ->
                fromCall(call)?.copy(line = document?.getLineNumber(call.textOffset)?.plus(1))
            }
    }

    private fun fromCall(call: PyCallExpression): ArtifactCandidate? {
        val calleeName = (call.callee as? PyReferenceExpression)?.referencedName ?: return null
        val firstStringArg = call.arguments.filterIsInstance<PyStringLiteralExpression>()
            .firstOrNull()?.stringValue ?: return null

        // Only accept project-root-relative paths (no leading / or ..).
        if (firstStringArg.startsWith("/") || firstStringArg.startsWith("..")) return null

        val ext = firstStringArg.substringAfterLast('.', "").lowercase()

        val kind = when {
            calleeName in FIGURE_CALLEE_NAMES && ext in FIGURE_EXTENSIONS -> ArtifactKind.FIGURE
            calleeName in VALUE_CALLEE_NAMES && ext in VALUE_EXTENSIONS -> ArtifactKind.VALUE
            ext in FIGURE_EXTENSIONS -> ArtifactKind.FIGURE
            ext in VALUE_EXTENSIONS -> ArtifactKind.VALUE
            else -> return null
        }

        val stem = firstStringArg.substringAfterLast('/').substringBeforeLast('.')
        val suggestedId = when (kind) {
            ArtifactKind.FIGURE -> "fig_$stem"
            ArtifactKind.VALUE -> stem
        }

        return ArtifactCandidate(kind, firstStringArg, suggestedId)
    }
}

/** The [PythonSupport] registered in `acadus-python.xml`. */
class PythonSupportImpl : PythonSupport {

    override fun candidatesInFile(project: Project, file: VirtualFile): List<ArtifactCandidate> =
        ReadAction.compute<List<ArtifactCandidate>, Throwable> {
            val pyFile = PsiManager.getInstance(project).findFile(file) as? PyFile ?: return@compute emptyList()
            PythonArtifactHeuristics.candidatesInFile(pyFile)
        }

    override fun candidateAt(element: PsiElement): ArtifactCandidate? = PythonArtifactHeuristics.candidateAt(element)

    override fun sdkHome(module: Module): String? =
        runCatching { PythonSdkUtil.findPythonSdk(module) }.getOrNull()?.homePath
}
