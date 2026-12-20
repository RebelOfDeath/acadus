package com.jetbrains.acadus.inspection

import com.intellij.codeInspection.LocalInspectionTool
import com.intellij.codeInspection.LocalQuickFix
import com.intellij.codeInspection.ProblemDescriptor
import com.intellij.codeInspection.ProblemHighlightType
import com.intellij.codeInspection.ProblemsHolder
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiElementVisitor
import com.jetbrains.acadus.engine.ExperimentOrigin
import com.jetbrains.acadus.engine.ExperimentPromotion
import com.jetbrains.acadus.engine.ExperimentPromotionException
import com.jetbrains.acadus.engine.ExperimentSupersession
import com.jetbrains.acadus.engine.ProvenanceGraphService
import java.io.File

/**
 * Warns on `\acadusvalue{id}` when the value comes from an experiment (an aggregate or a pinned
 * run) and a newer finished result exists for the same configuration. The rule for "newer" is in
 * [ExperimentSupersession]. The fix, [UpdateToLatestResultFix], aggregates again or points the
 * binding at the newest run.
 */
class LaTeXSupersededResultInspection : LocalInspectionTool() {

    companion object {
        private val VALUE_MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")
        private const val MIN_LENGTH = 15
        private const val MAX_LENGTH = 200
    }

    override fun buildVisitor(holder: ProblemsHolder, isOnTheFly: Boolean): PsiElementVisitor = object : PsiElementVisitor() {
        override fun visitElement(element: PsiElement) {
            // TeXiFy's PSI makes `\acadusvalue{id}` a command element of several tokens, so the macro is
            // the element whose whole text is the macro (checked by length first: most elements are far longer).
            if (element.textLength !in MIN_LENGTH..MAX_LENGTH) return
            val text = element.text
            val artifactId = VALUE_MACRO.matchEntire(text)?.groupValues?.get(1) ?: return
            if (element.children.any { it.text == text }) return
            val project = element.project
            val base = project.basePath?.let { File(it) } ?: return
            val decl = project.service<ProvenanceGraphService>().artifactDecl(artifactId) ?: return
            val origin = ExperimentOrigin.of(decl, base) ?: return
            val superseded = ExperimentSupersession.check(base, origin) ?: return
            holder.registerProblem(element, superseded.message(), ProblemHighlightType.WARNING, UpdateToLatestResultFix(artifactId))
        }
    }
}

/** "Update to the latest result": re-aggregate or re-point the artifact, then adopt the outputs, in a background task. */
class UpdateToLatestResultFix(private val artifactId: String) : LocalQuickFix {

    override fun getFamilyName(): String = "Update to the latest result"

    override fun startInWriteAction(): Boolean = false

    override fun applyFix(project: Project, descriptor: ProblemDescriptor) = run(project, artifactId)

    companion object {
        fun run(project: Project, artifactId: String) {
            object : Task.Backgroundable(project, "Acadus: updating $artifactId to the latest result", true) {
                override fun run(indicator: ProgressIndicator) {
                    val message = try {
                        ExperimentPromotion(project).updateToLatest(artifactId, indicator) to NotificationType.INFORMATION
                    } catch (e: ExperimentPromotionException) {
                        (e.message ?: "The update failed.") to NotificationType.WARNING
                    }
                    NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
                        ?.createNotification("Experiment result", message.first, message.second)?.notify(project)
                }
            }.queue()
        }
    }
}
