package io.acadus.ui

import com.intellij.ide.DataManager
import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.ActionPlaces
import com.intellij.openapi.actionSystem.ActionUiKind
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.actionSystem.DataContext
import com.intellij.openapi.actionSystem.ex.ActionUtil
import com.intellij.openapi.actionSystem.impl.SimpleDataContext
import com.intellij.openapi.components.service
import com.intellij.openapi.fileChooser.FileChooser
import com.intellij.openapi.fileChooser.FileChooserDescriptorFactory
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.ui.components.ActionLink
import com.intellij.util.ui.JBUI
import com.intellij.util.ui.UIUtil
import io.acadus.engine.AcadusEvents
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.kb.KnowledgeBaseService
import io.acadus.settings.AcadusProjectSettings
import java.awt.*
import java.io.File
import javax.swing.*
import javax.swing.border.CompoundBorder

/**
 * ONB1: Get Started checklist shown at the top of the Acadus tool window for new projects.
 *
 * Six steps, each with a live checkmark, action link, and dismiss control, plus an optional
 * seventh (a literature knowledge base) that never keeps the checklist open by itself.
 * Steps 1 to 3 are derived from the live graph; steps 4 to 6 are event-recorded.
 */
class GetStartedPanel(private val project: Project, parent: com.intellij.openapi.Disposable) : JPanel() {

    private data class Step(
        val label: String,
        val actionId: String?,
        val actionLabel: String,
        val isDone: () -> Boolean,
        // The action only runs with a .py file in its context, which a link click doesn't provide.
        val needsPythonScript: Boolean = false,
        // Offered, but never keeps the checklist open on its own.
        val optional: Boolean = false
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
            isDone = { project.service<ProvenanceGraphService>().graph().producers.isNotEmpty() },
            needsPythonScript = true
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
        ),
        Step(
            label = "Start a literature knowledge base (optional)",
            actionId = "Acadus.KnowledgeBase.SetUp",
            actionLabel = "Set up…",
            isDone = { KnowledgeBaseService.getInstance(project).isPresent() },
            optional = true
        )
    )

    private val checkLabels = steps.map { JLabel() }
    private val stepLabels = steps.mapIndexed { i, step -> JLabel("${i + 1}. ${step.label}") }
    private val links = arrayOfNulls<ActionLink>(steps.size)

    init {
        layout = BorderLayout()
        background = JBUI.CurrentTheme.Banner.INFO_BACKGROUND
        border = CompoundBorder(
            BorderFactory.createMatteBorder(0, 0, 1, 0, JBUI.CurrentTheme.CustomFrameDecorations.separatorForeground()),
            JBUI.Borders.empty(8)
        )

        val header = JPanel(BorderLayout())
        header.isOpaque = false
        val title = JLabel("Get started")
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

            row.add(stepLabels[i])

            if (!step.actionId.isNullOrBlank()) {
                val capturedActionId = step.actionId
                lateinit var link: ActionLink
                link = ActionLink(step.actionLabel) {
                    val action = ActionManager.getInstance().getAction(capturedActionId) ?: return@ActionLink
                    val script = if (step.needsPythonScript) {
                        FileChooser.chooseFile(
                            FileChooserDescriptorFactory.createSingleFileDescriptor("py").withTitle("Choose the Python Script to Register"),
                            project,
                            project.guessProjectDir()
                        ) ?: return@ActionLink
                    } else null
                    val event = AnActionEvent.createEvent(
                        actionDataContext(link, script), action.templatePresentation.clone(),
                        ActionPlaces.TOOLWINDOW_CONTENT, ActionUiKind.NONE, null
                    )
                    ActionUtil.performAction(action, event)
                }
                links[i] = link
                row.add(link)
            }

            stepsPanel.add(row)
            checkLabels[i].isOpaque = false
        }

        add(stepsPanel, BorderLayout.CENTER)

        // Subscribe to events that can change step states
        project.messageBus.connect(parent).subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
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

    /**
     * The link's own context, with the project always set: every step's action starts with
     * `e.project ?: return`, and the empty context these links used to pass made all of them no-ops.
     */
    internal fun actionDataContext(component: JComponent, file: VirtualFile? = null): DataContext =
        SimpleDataContext.builder()
            .setParent(DataManager.getInstance().getDataContext(component))
            .add(CommonDataKeys.PROJECT, project)
            .apply { if (file != null) add(CommonDataKeys.VIRTUAL_FILE, file) }
            .build()

    fun refresh() {
        SwingUtilities.invokeLater {
            val settings = AcadusProjectSettings.getInstance(project).state
            if (settings.onboardingDismissed) {
                isVisible = false
                return@invokeLater
            }

            val allDone = steps.filterNot { it.optional }.all { it.isDone() }
            if (allDone) {
                isVisible = false
                return@invokeLater
            }

            isVisible = true
            steps.forEachIndexed { i, step ->
                val done = step.isDone()
                checkLabels[i].text = if (done) "✓" else "○"
                checkLabels[i].foreground = if (done) DONE_COLOR else JBUI.CurrentTheme.ContextHelp.FOREGROUND
                // A done step keeps its check and loses its link: "Initialize the project Initialize..." next to a
                // check mark offered to do again what was done.
                stepLabels[i].foreground = if (done) JBUI.CurrentTheme.ContextHelp.FOREGROUND else UIUtil.getLabelForeground()
                links[i]?.isVisible = !done
            }
        }
    }

    /** The labels of the step links on show, for tests. */
    internal fun shownLinks(): List<String> = links.filterNotNull().filter { it.isVisible }.map { it.text }

    private companion object {
        val DONE_COLOR = com.intellij.ui.JBColor(0x208A3C, 0x5FB865)
    }
}
