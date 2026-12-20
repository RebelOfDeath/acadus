package com.jetbrains.acadus.ui

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.ui.Messages
import com.intellij.ui.SimpleListCellRenderer
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.ui.dsl.builder.AlignX
import com.intellij.ui.dsl.builder.panel
import com.intellij.openapi.progress.ProgressManager
import com.jetbrains.acadus.adapters.ExecutionService
import com.jetbrains.acadus.adapters.exp.ExpTarget
import com.jetbrains.acadus.adapters.exp.ExpTargetCheck
import com.jetbrains.acadus.adapters.exp.ExpTargetList
import com.jetbrains.acadus.adapters.exp.TargetCatalog
import com.jetbrains.acadus.settings.AcadusWorkspaceSettings
import com.jetbrains.acadus.settings.RunnerKind
import javax.swing.JComboBox
import javax.swing.JComponent

/**
 * Choosing the target of a run. Only acadus-exp has targets: with the built-in runner nothing is
 * shown, since it runs on this machine only.
 */
object TargetPicker {

    /** The outcome of asking: [Cancelled] stops the run; [Chosen] carries the target name to pass (null: let acadus-exp decide). */
    sealed class Choice {
        object Cancelled : Choice()
        class Chosen(val target: String?) : Choice()
    }

    /**
     * What the picker offers for [producerId], preselecting the last target used for it, else the
     * producer's `target:`, else the configured default. Pure, so a test can check it.
     */
    fun preselect(targets: ExpTargetList, last: String?, manifestTarget: String?): ExpTarget? {
        fun named(n: String?) = n?.let { name -> targets.targets.firstOrNull { it.name == name && it.valid } }
        return named(last) ?: named(manifestTarget) ?: targets.preselected
    }

    /** Whether to ask at all: acadus-exp is the runner and there is more than one valid target to choose from. */
    fun shouldAsk(runner: String, targets: ExpTargetList): Boolean =
        runner == RunnerKind.ACADUS_EXP && targets.error == null && targets.targets.count { it.valid } > 1

    /**
     * Asks on the EDT (loading the list with a modal progress first) and remembers the choice for
     * the producer in the workspace settings. [experimentTarget] is the `target:` of an experiment file, which comes before the producer's. Not asking returns [Choice.Chosen] with null, so
     * the run uses what it would have used anyway.
     */
    fun choose(project: Project, producerId: String, experimentTarget: String? = null): Choice {
        val runner = project.service<ExecutionService>().runnerKind()
        if (runner != RunnerKind.ACADUS_EXP) return Choice.Chosen(null)
        var list: ExpTargetList? = null
        ProgressManager.getInstance().runProcessWithProgressSynchronously({ list = TargetCatalog.list(project) }, "Loading acadus-exp targets", true, project)
        val targets = list ?: return Choice.Chosen(null)
        if (!shouldAsk(runner, targets)) return Choice.Chosen(null)
        val workspace = AcadusWorkspaceSettings.getInstance(project)
        val manifestTarget = project.service<com.jetbrains.acadus.engine.ProvenanceGraphService>().graph().producers.firstOrNull { it.id == producerId }?.target
        val initial = preselect(targets, workspace.lastTarget(producerId), experimentTarget ?: manifestTarget)
        val dialog = TargetPickerDialog(project, producerId, targets, initial)
        if (!dialog.showAndGet()) return Choice.Cancelled
        // The implicit local target has no name acadus-exp accepts; choosing it means passing no target.
        val chosen = dialog.selected()?.takeUnless { it.implicit }
        workspace.rememberTarget(producerId, chosen?.name)
        return Choice.Chosen(chosen?.name)
    }
}

/** A target list with a description line and a Check target button that shows the per-check results. */
class TargetPickerDialog(
    private val project: Project,
    private val producerId: String,
    private val targets: ExpTargetList,
    initial: ExpTarget?
) : DialogWrapper(project) {

    private val combo = JComboBox(targets.targets.filter { it.valid }.toTypedArray()).apply {
        renderer = SimpleListCellRenderer.create("") { t -> t.name + (if (t.isDefault) " (default)" else "") + "  " + t.summary }
        selectedItem = initial
    }
    private val results = JBTextArea(10, 60).apply { isEditable = false; lineWrap = true; wrapStyleWord = true }
    private val status = JBLabel()

    init {
        title = "Run $producerId on a target"
        setOKButtonText("Run")
        init()
    }

    fun selected(): ExpTarget? = combo.selectedItem as? ExpTarget

    override fun createCenterPanel(): JComponent = panel {
        row("Target:") { cell(combo).align(AlignX.FILL) }
        val invalid = targets.targets.filter { !it.valid }
        if (invalid.isNotEmpty()) {
            row { comment("Not offered, invalid: " + invalid.joinToString("; ") { it.name + (it.problems.firstOrNull()?.let { p -> " ($p)" } ?: "") }) }
        }
        row {
            button("Check target") { check() }
            cell(status)
        }
        row { cell(JBScrollPane(results)).align(AlignX.FILL) }
    }

    private fun check() {
        val target = selected()?.name
        status.text = "Checking ${target ?: "the default target"}..."
        results.text = ""
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = TargetCatalog.check(project, target)
            ApplicationManager.getApplication().invokeLater({
                status.text = if (result.ok) "All checks passed." else if (result.error != null) "The check did not run." else "${result.failed} check(s) failed."
                results.text = formatCheck(result)
            }, ModalityState.any())
        }
    }

    companion object {
        /** `ok`, `warning`, and `failed` lines, one per check, as `targets check` reports them. */
        fun formatCheck(result: ExpTargetCheck): String = when {
            result.error != null -> result.error
            result.checks.isEmpty() -> "No checks were reported."
            else -> result.checks.joinToString("\n") { "[${it.status}] ${it.check}: ${it.message}" }
        }
    }
}

/** Runs `targets check` for a target and shows the results; for the Provenance tab and the gear menu. */
object CheckTargetAction {
    fun run(project: Project, target: String?) {
        object : Task.Backgroundable(project, "Checking target ${target ?: ""}", true) {
            override fun run(indicator: ProgressIndicator) {
                val result = TargetCatalog.check(project, target)
                ApplicationManager.getApplication().invokeLater {
                    Messages.showInfoMessage(
                        project,
                        (if (result.ok) "All checks passed.\n\n" else "") + TargetPickerDialog.formatCheck(result),
                        "Target ${result.target.ifBlank { target.orEmpty() }}"
                    )
                }
            }
        }.queue()
    }
}
