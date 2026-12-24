package io.acadus.ui

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import io.acadus.engine.rules.LocatedRule
import io.acadus.engine.rules.ModelCall
import io.acadus.engine.rules.RuleState
import io.acadus.engine.rules.TextRuleService
import io.acadus.settings.AcadusSettings
import io.acadus.settings.RulesOnBroken

/**
 * After new results: says which claims in the text the values now contradict. No model is called, unless the setting
 * asks for new wording: then each proposal is reviewed first, and what is still broken is shown.
 */
object TextRuleAfterRun {

    fun check(project: Project) {
        object : Task.Backgroundable(project, "Acadus: testing text rules", true) {
            override fun run(indicator: ProgressIndicator) {
                val broken = broken(project)
                if (broken.isEmpty()) return
                val suggest = AcadusSettings.getInstance().state.rulesOnBroken == RulesOnBroken.SUGGEST &&
                    ModelCall.allowed(project)
                if (suggest) WordingFlow.suggest(project) { announce(project, broken(project)) }
                else announce(project, broken)
            }
        }.queue()
    }

    private fun broken(project: Project): List<LocatedRule> =
        project.service<TextRuleService>().check().rules.filter { it.checked.state == RuleState.BROKEN }

    private fun announce(project: Project, broken: List<LocatedRule>) {
        if (broken.isNotEmpty() && !project.isDisposed) {
            AcadusNotifications.notifyBrokenClaims(project, broken) { WordingFlow.suggest(project) }
        }
    }
}
