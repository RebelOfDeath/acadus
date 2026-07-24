package com.jetbrains.acadus.ui

import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.DataContext
import com.intellij.openapi.actionSystem.ex.ActionUtil
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.ui.components.ActionLink
import com.intellij.util.ui.JBUI
import com.jetbrains.acadus.engine.AcadusEvents
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.settings.AcadusProjectSettings
import java.awt.*
import java.io.File
import javax.swing.*
import javax.swing.border.CompoundBorder

/**
 * ONB1: Get Started checklist shown at the top of the Acadus tool window for new projects.
 *
 * Six steps, each with a live checkmark, action link, and dismiss control.
 * Steps 1–3 are derived from the live graph; steps 4–6 are event-recorded.
 */
class GetStartedPanel(private val project: Project) : JPanel() {

    private data class Step(
        val label: String,
        val actionId: String?,
        val actionLabel: String,
        val isDone: () -> Boolean
    )

    private val steps = listOf(
        Step(
            label = "Initialize the project",
            actionId = "Acadus.InitializeProject",
            actionLabel = "Initialize…",
            isDone = { File(project.basePath ?: "", ".acadus/manifest.yaml").exists() }
        ),
        Step(
            label = "Register a producer",
            actionId = "Acadus.RegisterProducer",
            actionLabel = "Register…",
            isDone = { project.service<ProvenanceGraphService>().graph().producers.isNotEmpty() }
        ),
        Step(
            label = "Bind a value in the manuscript",
            actionId = null,
            actionLabel = "Open manuscript",
            isDone = { project.service<ProvenanceGraphService>().graph().bindings.isNotEmpty() }
        ),
        Step(
            label = "Regenerate (run a producer)",
            actionId = "Acadus.RegenerateAllStale",
            actionLabel = "Regenerate",
            isDone = { AcadusProjectSettings.getInstance(project).state.onboardingPropagated }
        ),
        Step(
            label = "Approve a rewrite",
            actionId = null,
            actionLabel = "",
            isDone = { AcadusProjectSettings.getInstance(project).state.onboardingApproved }
        ),
        Step(
            label = "Compile the PDF (LaTeX projects)",
            actionId = null,
            actionLabel = "",
            isDone = { AcadusProjectSettings.getInstance(project).state.onboardingCompiled }
        )
    )

    private val checkLabels = steps.map { JLabel() }

    init {
        layout = BorderLayout()
        background = JBUI.CurrentTheme.Banner.INFO_BACKGROUND
        border = CompoundBorder(
            BorderFactory.createMatteBorder(0, 0, 1, 0, JBUI.CurrentTheme.CustomFrameDecorations.separatorForeground()),
            JBUI.Borders.empty(8)
        )

        val header = JPanel(BorderLayout())
        header.isOpaque = false
        val title = JLabel("Get Started with Acadus")
        title.font = title.font.deriveFont(Font.BOLD)
        header.add(title, BorderLayout.CENTER)

        val dismissBtn = JButton("Hide")
        dismissBtn.isBorderPainted = false
        dismissBtn.isContentAreaFilled = false
        dismissBtn.cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR)
        dismissBtn.addActionListener {
            AcadusProjectSettings.getInstance(project).state.onboardingDismissed = true
            isVisible = false
        }
        header.add(dismissBtn, BorderLayout.EAST)
        add(header, BorderLayout.NORTH)

        val stepsPanel = JPanel()
        stepsPanel.isOpaque = false
        stepsPanel.layout = BoxLayout(stepsPanel, BoxLayout.Y_AXIS)
        stepsPanel.border = JBUI.Borders.emptyTop(4)

        steps.forEachIndexed { i, step ->
            val row = JPanel(FlowLayout(FlowLayout.LEFT, 4, 2))
            row.isOpaque = false

            checkLabels[i].preferredSize = Dimension(16, 16)
            row.add(checkLabels[i])

            val lbl = JLabel("${i + 1}. ${step.label}")
            row.add(lbl)

            if (!step.actionId.isNullOrBlank()) {
                val capturedActionId = step.actionId
                val link = ActionLink(step.actionLabel) {
                    val action = ActionManager.getInstance().getAction(capturedActionId) ?: return@ActionLink
                    @Suppress("DEPRECATION")
                    val event = AnActionEvent.createFromDataContext("", action.templatePresentation.clone(), DataContext.EMPTY_CONTEXT)
                    ActionUtil.performAction(action, event)
                }
                row.add(link)
            }

            stepsPanel.add(row)
            checkLabels[i].isOpaque = false
        }

        add(stepsPanel, BorderLayout.CENTER)

        // Subscribe to events that can change step states
        project.messageBus.connect().subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
            override fun graphRebuilt() = refresh()
            override fun propagationCompleted() {
                AcadusProjectSettings.getInstance(project).state.onboardingPropagated = true
                refresh()
            }
            override fun pdfStateChanged() {
                AcadusProjectSettings.getInstance(project).state.onboardingCompiled = true
                refresh()
            }
        })

        refresh()
    }

    fun refresh() {
        SwingUtilities.invokeLater {
            val settings = AcadusProjectSettings.getInstance(project).state
            if (settings.onboardingDismissed) {
                isVisible = false
                return@invokeLater
            }

            val allDone = steps.all { it.isDone() }
            if (allDone) {
                isVisible = false
                return@invokeLater
            }

            isVisible = true
            steps.forEachIndexed { i, step ->
                val done = step.isDone()
                checkLabels[i].text = if (done) "✓" else "○"
                checkLabels[i].foreground = if (done) Color(0, 128, 0) else Color.GRAY
            }
        }
    }
}
