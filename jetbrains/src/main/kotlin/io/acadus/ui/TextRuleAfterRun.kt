package io.acadus.ui

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import io.acadus.engine.rules.RuleState
import io.acadus.engine.rules.TextRuleService

/** After new results: says which claims in the text the values now contradict. No model call. */
object TextRuleAfterRun {

    fun check(project: Project) {
        object : Task.Backgroundable(project, "Acadus: testing text rules", true) {
            override fun run(indicator: ProgressIndicator) {
                val broken = project.service<TextRuleService>().check().rules.filter { it.checked.state == RuleState.BROKEN }
                if (broken.isNotEmpty() && !project.isDisposed) AcadusNotifications.notifyBrokenClaims(project, broken)
            }
        }.queue()
    }
}
