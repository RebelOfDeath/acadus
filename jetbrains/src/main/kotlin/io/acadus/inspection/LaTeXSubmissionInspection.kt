package io.acadus.inspection

import com.intellij.codeInspection.InspectionManager
import com.intellij.codeInspection.LocalInspectionTool
import com.intellij.codeInspection.ProblemDescriptor
import com.intellij.codeInspection.ProblemHighlightType
import com.intellij.openapi.util.TextRange
import com.intellij.psi.PsiFile
import io.acadus.adapters.kb.SubmissionReport
import io.acadus.engine.kb.SubmissionFindings

/** Marks the lines that the last Check Before Submission found something on, while they are unchanged. */
class LaTeXSubmissionInspection : LocalInspectionTool() {

    override fun checkFile(file: PsiFile, manager: InspectionManager, isOnTheFly: Boolean): Array<ProblemDescriptor>? {
        val path = file.originalFile.virtualFile?.path ?: return null
        val findings = SubmissionFindings.getInstance(file.project).of(path)
        if (findings.isEmpty()) return null
        val lines = file.viewProvider.contents.toString().split('\n')
        val starts = lines.runningFold(0) { offset, line -> offset + line.length + 1 }
        return findings.mapNotNull { finding ->
            val index = finding.line - 1
            val line = lines.getOrNull(index)?.removeSuffix("\r")
            if (line != finding.text || line.isBlank()) return@mapNotNull null
            val start = starts[index] + line.indexOfFirst { !it.isWhitespace() }
            val type = if (finding.label == SubmissionReport.WRONG) ProblemHighlightType.WARNING else ProblemHighlightType.WEAK_WARNING
            manager.createProblemDescriptor(file, TextRange(start, starts[index] + line.trimEnd().length), finding.message, type, isOnTheFly)
        }.toTypedArray()
    }
}
