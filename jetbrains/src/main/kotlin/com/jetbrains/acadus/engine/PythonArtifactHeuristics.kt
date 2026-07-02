package com.jetbrains.acadus.engine

import com.intellij.psi.PsiElement
import com.intellij.psi.util.PsiTreeUtil
import com.jetbrains.python.psi.PyCallExpression
import com.jetbrains.python.psi.PyFile
import com.jetbrains.python.psi.PyReferenceExpression
import com.jetbrains.python.psi.PyStringLiteralExpression
import com.jetbrains.acadus.model.ArtifactKind

data class ArtifactCandidate(
    val kind: ArtifactKind,
    val path: String,             // project-root-relative path extracted from the literal
    val suggestedId: String,      // derived from the filename stem
    val callElement: PyCallExpression
)

/**
 * Heuristics for finding artifact-producing calls in Python PSI.
 * Used by both [DeclareArtifactIntention] (single call) and [RegisterProducerAction] (whole file).
 *
 * Name-based detection only — no type inference, stays Dumb-mode safe.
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
    fun candidatesInFile(pyFile: PyFile): List<ArtifactCandidate> =
        PsiTreeUtil.findChildrenOfType(pyFile, PyCallExpression::class.java)
            .mapNotNull { fromCall(it) }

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

        return ArtifactCandidate(kind, firstStringArg, suggestedId, call)
    }
}
