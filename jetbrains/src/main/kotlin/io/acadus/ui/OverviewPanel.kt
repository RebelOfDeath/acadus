package io.acadus.ui

import com.intellij.icons.AllIcons
import com.intellij.ide.BrowserUtil
import com.intellij.ide.DataManager
import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.ActionPlaces
import com.intellij.openapi.actionSystem.ActionUiKind
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.actionSystem.ex.ActionUtil
import com.intellij.openapi.actionSystem.impl.SimpleDataContext
import com.intellij.openapi.components.service
import com.intellij.openapi.fileChooser.FileChooser
import com.intellij.openapi.fileChooser.FileChooserDescriptorFactory
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.dsl.builder.AlignX
import com.intellij.ui.dsl.builder.MAX_LINE_LENGTH_WORD_WRAP
import com.intellij.ui.dsl.builder.Panel
import com.intellij.ui.dsl.builder.panel
import com.intellij.util.ui.JBUI
import io.acadus.AcadusBundle
import io.acadus.engine.AcadusProjectDetector
import io.acadus.engine.PaperTemplate
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.kb.KnowledgeBaseService
import io.acadus.engine.kb.KnowledgeBaseStatus
import io.acadus.engine.latex.LaTeXPdfSyncService
import io.acadus.engine.setup.FeatureState
import io.acadus.engine.setup.FeatureStatus
import io.acadus.engine.setup.SetupCatalogue
import io.acadus.engine.setup.SetupService
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.AcadusWebHelpProvider
import java.awt.BorderLayout
import javax.swing.Icon
import javax.swing.JComponent
import javax.swing.JPanel

/**
 * The tool window's first tab. Without an Acadus project it asks what the person wants to do and lists what
 * Acadus offers. In a project it shows the state, the steps to the first tracked number, the features in use
 * and the ones that are not. The features come from [SetupCatalogue], which every surface shares.
 */
internal class OverviewPanel(
    private val project: Project,
    parent: com.intellij.openapi.Disposable,
    /** Asks the tool window to compute [Facts] again, after an action of this tab ran. */
    private val recompute: () -> Unit = {}
) : JPanel(BorderLayout()) {

    private val getStarted = GetStartedPanel(project, parent)
    // Tracks the viewport's width, so descriptions wrap to the tool window instead of scrolling sideways.
    private val holder = object : JPanel(BorderLayout()), javax.swing.Scrollable {
        override fun getPreferredScrollableViewportSize() = preferredSize
        override fun getScrollableUnitIncrement(visibleRect: java.awt.Rectangle, orientation: Int, direction: Int) = JBUI.scale(16)
        override fun getScrollableBlockIncrement(visibleRect: java.awt.Rectangle, orientation: Int, direction: Int) = visibleRect.height
        override fun getScrollableTracksViewportWidth() = true
        override fun getScrollableTracksViewportHeight() = false
    }

    /**
     * What the Overview shows that takes file reads to find out. [compute] runs off the UI thread;
     * null fields are not known yet and the panel leaves them out.
     */
    data class Facts(
        val stale: Int?,
        val pdfCurrent: Boolean?,
        val kb: KnowledgeBaseStatus?,
        /** Every feature with its state. */
        val features: List<FeatureStatus>? = null
    ) {
        companion object {
            val UNKNOWN = Facts(null, null, null)

            /** Reads the facts; hashes, so never on the UI thread. */
            fun compute(project: Project, stale: Int): Facts = Facts(
                stale = stale,
                pdfCurrent = runCatching { project.service<LaTeXPdfSyncService>().isPdfCurrent() }.getOrNull(),
                kb = runCatching { KnowledgeBaseService.getInstance(project).status() }.getOrNull(),
                features = SetupService.getInstance(project).status()
            )
        }
    }

    private var facts: Facts = Facts.UNKNOWN

    init {
        add(JBScrollPane(holder, JBScrollPane.VERTICAL_SCROLLBAR_AS_NEEDED, JBScrollPane.HORIZONTAL_SCROLLBAR_NEVER).apply { border = JBUI.Borders.empty() }, BorderLayout.CENTER)
        refresh()
    }

    /** Shows [newFacts], computed off the UI thread. */
    fun refresh(newFacts: Facts) {
        facts = newFacts
        refresh()
    }

    fun refresh() {
        getStarted.refresh()
        holder.removeAll()
        holder.add(build(), BorderLayout.NORTH)
        holder.revalidate()
        holder.repaint()
    }

    private fun build(): JComponent {
        // The manifest, not .acadus/: linking a knowledge base in a folder that is no Acadus project creates that folder.
        val enabled = AcadusProjectDetector.hasManifest(project)
        val features = facts.features
        val numbersInUse = features == null || features.any { it.feature.id == "numbers" && it.state == FeatureState.InUse }
        return panel {
            if (enabled) {
                row { label(project.name).bold() }
                // A project for experiments only has no manuscript to report on.
                if (numbersInUse || project.service<ProvenanceGraphService>().graph().producers.isNotEmpty()) status()
                if (numbersInUse && getStarted.isVisible) {
                    row { cell(getStarted).align(AlignX.FILL) }.topGap(com.intellij.ui.dsl.builder.TopGap.SMALL)
                }
                if (features != null) {
                    inUse(features)
                    available(features.filter { it.state != FeatureState.InUse })
                }
            } else {
                firstScreen()
            }
            footer()
        }.withBorder(JBUI.Borders.empty(10, 12))
    }

    // --- The first screen --------------------------------------------------------------------

    /** One question with its answers, and the rest of the list below it. TypeScript: `buildStartState`. */
    private fun Panel.firstScreen() {
        val catalogue = SetupCatalogue.instance
        row { label(catalogue.question).applyToComponent { font = JBUI.Fonts.label(16f).asBold() } }
        row { comment(catalogue.hint, maxLineLength = MAX_LINE_LENGTH_WORD_WRAP) }
        // The states take file reads; until they are known every feature shows without one.
        val features = facts.features
        val rows = features ?: catalogue.features.map { FeatureStatus(it, FeatureState.Ready) }
        for (job in rows.filter { it.feature.isJob && it.state != FeatureState.InUse }) job(job)
        if (features != null) inUse(features)
        available(rows.filter { !it.feature.isJob && it.state != FeatureState.InUse }, known = features != null)
    }

    /** One answer to the first question: the job, which starts it, what it does, and what it still needs. */
    private fun Panel.job(status: FeatureStatus) {
        val feature = status.feature
        row {
            icon(icon(feature.id))
            val action = SetupCatalogue.action(status)
            if (action != null) link(feature.title) { runAction(action.action) }
            else label(feature.title).bold()
        }.topGap(com.intellij.ui.dsl.builder.TopGap.SMALL)
        indent {
            row {
                val needs = if (status.state is FeatureState.Needs) " ${SetupCatalogue.stateText(status.state)}." else ""
                comment(feature.summary + needs, maxLineLength = MAX_LINE_LENGTH_WORD_WRAP)
            }
        }
    }

    /** The features that are not in use: one line each, with the state and the action that starts it. */
    private fun Panel.available(features: List<FeatureStatus>, known: Boolean = true) {
        if (features.isEmpty()) return
        group(SetupCatalogue.instance.alsoAvailable) {
            for (status in features) row {
                val feature = status.feature
                label(feature.title).applyToComponent {
                    toolTipText = feature.summary
                    accessibleContext.accessibleDescription = feature.summary
                }
                val state = when {
                    !known -> ""
                    feature.id == "template" && status.state == FeatureState.Ready ->
                        PaperTemplate.fromId(AcadusProjectSettings.getInstance(project).paperTemplate()).displayName
                    else -> SetupCatalogue.stateText(status.state)
                }
                if (state.isNotEmpty()) label(state).applyToComponent { foreground = JBUI.CurrentTheme.ContextHelp.FOREGROUND }
                SetupCatalogue.action(status)?.let { action -> link(action.label) { runAction(action.action) } }
            }
        }
    }

    // --- Where the project stands ----------------------------------------------------------

    private fun Panel.status() {
        val graphService = project.service<ProvenanceGraphService>()
        val graph = graphService.graph()
        val artifacts = graph.producers.sumOf { it.artifacts.size }
        val stale = facts.stale ?: 0
        val problems = graphService.problems.size

        row {
            label(
                "${plural(artifacts, "artifact")} from ${plural(graph.producers.size, "producer")}, " +
                    "used ${plural(graph.bindings.size, "time")} in the manuscript"
            ).applyToComponent { foreground = JBUI.CurrentTheme.ContextHelp.FOREGROUND }
        }
        row {
            when {
                problems > 0 -> {
                    icon(AllIcons.General.Error)
                    label("${plural(problems, "manifest problem")}; see the Issues tab")
                }
                stale > 0 -> {
                    icon(AllIcons.General.Warning)
                    label("${plural(stale, "artifact")} out of date")
                    link("Regenerate all") { runAction("Acadus.RegenerateAllStale") }
                }
                artifacts > 0 -> {
                    icon(AllIcons.General.InspectionsOK)
                    label("Every result in the manuscript is up to date")
                }
                else -> {
                    icon(AllIcons.General.Information)
                    label("No results declared yet")
                    link("Register a producer…") { registerProducer() }
                }
            }
        }
        val pdfCurrent = facts.pdfCurrent
        if (pdfCurrent == false) {
            row {
                icon(AllIcons.General.Warning)
                label("The PDF is out of date with the propagated values")
            }
        }
    }

    // --- What Acadus does ------------------------------------------------------------------

    /** The features in use, in the order of the list. Some have a state and actions of their own. */
    private fun Panel.inUse(features: List<FeatureStatus>) {
        val used = features.filter { it.state == FeatureState.InUse }
        if (used.isEmpty()) return
        group(AcadusBundle.message("setup.inUse")) {
            for (status in used) when (status.feature.id) {
                "numbers" -> numbers()
                "overleaf" -> overleaf()
                "papers" -> knowledgeBase()
                else -> feature(icon(status.feature.id), status.feature.title, "", status.feature.summary, "io.acadus.${status.feature.topic}") {
                    SetupCatalogue.action(status)?.let { action -> link(action.label) { runAction(action.action) } }
                }
            }
        }
    }

    private fun Panel.numbers() {
        val graph = project.service<ProvenanceGraphService>().graph()
        val stale = facts.stale ?: 0
        feature(
            AllIcons.Nodes.DataTables, "Track results", plural(graph.producers.size, "producer"),
            "Declare which script produces each figure and number. Acadus fingerprints its inputs and marks results stale when code or data change.",
            AcadusWebHelpProvider.TOPIC_ARTIFACTS
        ) {
            link("Register producer…") { registerProducer() }
            link("Open manifest") { openFile(".acadus/manifest.yaml") }
        }
        feature(
            AllIcons.Actions.Execute, "Keep the paper current", if (stale > 0) "${plural(stale, "result")} stale" else "Up to date",
            "Regenerating reruns producers, writes values into acadus-values.tex, and proposes a new wording for sentences whose numbers changed.",
            AcadusWebHelpProvider.TOPIC_MANUSCRIPT
        ) {
            link("Regenerate stale") { runAction("Acadus.RegenerateAllStale") }
            link("Use current outputs") { runAction("Acadus.PropagateFromOutputs") }
        }
        feature(
            AllIcons.FileTypes.Text, "Write the manuscript", "${plural(graph.bindings.size, "binding")}",
            "Bind values with \\acadusvalue{id} and figures with Bind as Figure. Every .tex file opens next to its PDF, with SyncTeX both ways.",
            AcadusWebHelpProvider.TOPIC_MANUSCRIPT
        ) {}
    }

    private fun Panel.overleaf() {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        feature(
            AllIcons.Actions.Upload, "Overleaf",
            if (ps.overleafLastSyncedCommit.isBlank()) "Connected, not synced yet"
            else "Synced at ${ps.overleafLastSyncedCommit.take(7)}",
            "Connected to ${ps.overleafRemoteUrl.removePrefix("https://git.overleaf.com/")}" +
                (if (ps.overleafAutoPullMinutes > 0) ", pulling every ${ps.overleafAutoPullMinutes} min." else "."),
            AcadusWebHelpProvider.TOPIC_OVERLEAF_SYNC
        ) {
            link("Pull") { runAction("Acadus.PullFromOverleaf") }
            link("Push") { runAction("Acadus.PushToOverleaf") }
        }
    }

    private fun Panel.knowledgeBase() {
        val kb = facts.kb
        feature(
            AllIcons.Nodes.Related, "Knowledge base",
            if (kb == null) ""
            else plural(kb.papers, "paper") + (if (kb.openProposals > 0) ", ${plural(kb.openProposals, "proposal")} to review" else ""),
            "An acadus-kb graph of the papers behind the project: concepts, claims, and open challenges, for you and your agents.",
            AcadusWebHelpProvider.TOPIC_KNOWLEDGE_BASE
        ) {
            link("Open") { runAction("Acadus.KnowledgeBase.Open") }
        }
    }

    /**
     * One feature: a line with its name and state, its description on hover (and for screen readers) and
     * behind the help icon, and its actions below. The features used to be eight paragraphs of text.
     */
    private fun Panel.feature(
        icon: Icon, title: String, state: String, description: String, topic: String,
        links: com.intellij.ui.dsl.builder.Row.() -> Unit
    ) {
        row {
            icon(icon)
            label(title).bold().applyToComponent {
                toolTipText = description
                accessibleContext.accessibleDescription = description
            }
            if (state.isNotEmpty()) label(state).applyToComponent { foreground = JBUI.CurrentTheme.ContextHelp.FOREGROUND }
            contextHelp(description, title)
        }.topGap(com.intellij.ui.dsl.builder.TopGap.SMALL)
        indent {
            row {
                links()
                docs(topic, "Learn more")
            }
        }
    }

    private fun Panel.footer() {
        separator().topGap(com.intellij.ui.dsl.builder.TopGap.MEDIUM)
        row {
            link("Documentation") { BrowserUtil.browse(AcadusWebHelpProvider.urlFor(AcadusWebHelpProvider.TOPIC_HOME)) }
            link("Settings") { runAction("Acadus.OpenSettings") }
            link("About Acadus") { runAction("Acadus.About") }
        }
    }

    private fun com.intellij.ui.dsl.builder.Row.docs(topic: String, text: String) {
        browserLink(text, AcadusWebHelpProvider.urlFor(topic))
    }

    private fun icon(id: String): Icon = FEATURE_ICONS[id] ?: AllIcons.General.Information

    // --- Running things ----------------------------------------------------------------------

    private fun runAction(id: String, file: VirtualFile? = null) {
        val action = ActionManager.getInstance().getAction(id) ?: return
        val context = SimpleDataContext.builder()
            .setParent(DataManager.getInstance().getDataContext(this))
            .add(CommonDataKeys.PROJECT, project)
            .apply { if (file != null) add(CommonDataKeys.VIRTUAL_FILE, file) }
            .build()
        val event = AnActionEvent.createEvent(context, action.templatePresentation.clone(), ActionPlaces.TOOLWINDOW_CONTENT, ActionUiKind.NONE, null)
        ActionUtil.performAction(action, event)
        recompute()
    }

    /** Register as Producer needs a Python file in its context, which a link does not have. */
    private fun registerProducer() {
        val script = FileChooser.chooseFile(
            FileChooserDescriptorFactory.createSingleFileDescriptor("py").withTitle("Choose the Python Script to Register"),
            project, project.guessProjectDir()
        ) ?: return
        runAction("Acadus.RegisterProducer", script)
    }

    private fun openFile(relative: String) {
        val vf = project.guessProjectDir()?.findFileByRelativePath(relative) ?: return
        com.intellij.openapi.fileEditor.FileEditorManager.getInstance(project).openFile(vf, true)
    }

    private fun plural(n: Int, noun: String) = "$n $noun" + if (n == 1) "" else "s"

    internal companion object {
        /** An icon for each feature of the shared list. */
        val FEATURE_ICONS: Map<String, Icon> = mapOf(
            "numbers" to AllIcons.Nodes.DataTables,
            "references" to AllIcons.Nodes.PpLib,
            "figures" to AllIcons.Actions.Edit,
            "slides" to AllIcons.Actions.PreviewDetails,
            "papers" to AllIcons.Nodes.Related,
            "experiments" to AllIcons.Actions.Execute,
            "overleaf" to AllIcons.Actions.Upload,
            "pdf" to AllIcons.Actions.Compile,
            "zotero" to AllIcons.Actions.Search,
            "rewrites" to AllIcons.FileTypes.Text,
            "rules" to AllIcons.Actions.Checked,
            "template" to AllIcons.Nodes.Template,
            "submission" to AllIcons.General.InspectionsOK,
            "comments" to AllIcons.General.Balloon,
            "ideas" to AllIcons.Actions.IntentionBulb,
            "agents" to AllIcons.Actions.Lightning
        )
    }
}
