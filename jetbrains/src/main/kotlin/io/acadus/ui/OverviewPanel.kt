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
import com.intellij.openapi.options.ShowSettingsUtil
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.dsl.builder.AlignX
import com.intellij.ui.dsl.builder.MAX_LINE_LENGTH_WORD_WRAP
import com.intellij.ui.dsl.builder.Panel
import com.intellij.ui.dsl.builder.panel
import com.intellij.util.ui.JBUI
import io.acadus.engine.AcadusProjectDetector
import io.acadus.engine.PaperTemplate
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.kb.KnowledgeBaseService
import io.acadus.engine.kb.KnowledgeBaseStatus
import io.acadus.engine.latex.LaTeXPdfSyncService
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.AcadusWebHelpProvider
import java.awt.BorderLayout
import javax.swing.Icon
import javax.swing.JComponent
import javax.swing.JPanel

/**
 * The tool window's first tab: where the project stands, the Get Started checklist for a new
 * project, and every area of Acadus in one line each, with the action that starts it and the
 * page that explains it. So that what Acadus can do is visible without knowing the menus.
 */
internal class OverviewPanel(private val project: Project, parent: com.intellij.openapi.Disposable) : JPanel(BorderLayout()) {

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
    data class Facts(val stale: Int?, val pdfCurrent: Boolean?, val kb: KnowledgeBaseStatus?) {
        companion object {
            val UNKNOWN = Facts(null, null, null)

            /** Reads the facts; hashes, so never on the UI thread. */
            fun compute(project: Project, stale: Int): Facts = Facts(
                stale = stale,
                pdfCurrent = runCatching { project.service<LaTeXPdfSyncService>().isPdfCurrent() }.getOrNull(),
                kb = runCatching { KnowledgeBaseService.getInstance(project).status() }.getOrNull()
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
        return panel {
            if (enabled) {
                status()
                if (getStarted.isVisible) {
                    row { cell(getStarted).align(AlignX.FILL) }.topGap(com.intellij.ui.dsl.builder.TopGap.SMALL)
                }
                features()
            } else {
                // Before initialization the one thing to do is Initialize: the checklist's first step and the
                // feature links (Register producer, Regenerate) only repeated it or could not work yet.
                notSetUp()
            }
            footer()
        }.withBorder(JBUI.Borders.empty(10, 12))
    }

    // --- Where the project stands ----------------------------------------------------------

    private fun Panel.notSetUp() {
        row { label("This project is not an Acadus project yet").bold() }
        row {
            text("Initializing creates .acadus/ with the manifest, a manuscript from a plain or venue template, " +
                "and the instructions AI agents need. Nothing existing is overwritten.", maxLineLength = MAX_LINE_LENGTH_WORD_WRAP)
        }
        row {
            button("Initialize Research Project…") { runAction("Acadus.InitializeProject") }
                .applyToComponent { putClientProperty(com.intellij.ide.ui.laf.darcula.ui.DarculaButtonUI.DEFAULT_STYLE_KEY, true) }
            docs(AcadusWebHelpProvider.TOPIC_INITIALIZE, "Getting started")
        }
        row {
            comment(
                "Then: tracked results, stale markers, regeneration and reviewed rewrites, venue templates, Overleaf, " +
                    "Zotero references, a literature knowledge base, and Acadus tools for AI agents.",
                maxLineLength = MAX_LINE_LENGTH_WORD_WRAP
            )
        }.topGap(com.intellij.ui.dsl.builder.TopGap.SMALL)
        row {
            label("Only want a knowledge base of your papers? It needs no Acadus project.")
        }.topGap(com.intellij.ui.dsl.builder.TopGap.SMALL)
        row { link("Set up or open a knowledge base…") { runAction("Acadus.KnowledgeBase.SetUp") } }
    }

    private fun Panel.status() {
        val graphService = project.service<ProvenanceGraphService>()
        val graph = graphService.graph()
        val artifacts = graph.producers.sumOf { it.artifacts.size }
        val stale = facts.stale ?: 0
        val problems = graphService.problems.size

        row { label(project.name).bold() }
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

    private fun Panel.features() {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        val kb = facts.kb
        // The MCP Server plugin's toolset extension point exists only while that plugin is enabled.
        val mcpOn = com.intellij.openapi.application.ApplicationManager.getApplication().extensionArea.hasExtensionPoint("com.intellij.mcpServer.mcpToolset")

        val graph = project.service<ProvenanceGraphService>().graph()
        val stale = facts.stale ?: 0
        group("Features") {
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
            feature(
                AllIcons.Nodes.Template, "Venue templates",
                PaperTemplate.fromId(AcadusProjectSettings.getInstance(project).paperTemplate()).displayName,
                "Move the manuscript to another venue with an AI-reconciled diff you review hunk by hunk.",
                AcadusWebHelpProvider.TOPIC_TEMPLATES
            ) {
                link("Change template…") { runAction("Acadus.MigrateTemplate") }
            }
            feature(
                AllIcons.Actions.Upload, "Overleaf",
                if (ps.overleafRemoteUrl.isBlank()) "Not connected"
                else if (ps.overleafLastSyncedCommit.isBlank()) "Connected, not synced yet"
                else "Synced at ${ps.overleafLastSyncedCommit.take(7)}",
                if (ps.overleafRemoteUrl.isBlank()) "Sync the manuscript with an Overleaf project through git, with conflict review."
                else "Connected to ${ps.overleafRemoteUrl.removePrefix("https://git.overleaf.com/")}" +
                    (if (ps.overleafAutoPullMinutes > 0) ", pulling every ${ps.overleafAutoPullMinutes} min." else "."),
                AcadusWebHelpProvider.TOPIC_OVERLEAF_SYNC
            ) {
                if (ps.overleafRemoteUrl.isBlank()) link("Connect…") { runAction("Acadus.ConnectOverleaf") }
                else {
                    link("Pull") { runAction("Acadus.PullFromOverleaf") }
                    link("Push") { runAction("Acadus.PushToOverleaf") }
                }
            }
            feature(
                AllIcons.Nodes.PpLib, "References", "",
                "Add references from your Zotero libraries to the .bib file, and check that every entry is a real paper.",
                AcadusWebHelpProvider.TOPIC_ZOTERO
            ) {
                link("Zotero library…") { runAction("Acadus.SearchZoteroLibrary") }
                link("Check citations") { runAction("Acadus.CheckCitations") }
            }
            feature(
                AllIcons.Nodes.Related, "Knowledge base",
                if (kb == null || !kb.present) "Not set up"
                else plural(kb.papers, "paper") + (if (kb.openProposals > 0) ", ${plural(kb.openProposals, "proposal")} to review" else ""),
                "An acadus-kb graph of the papers behind the project: concepts, claims, and open challenges, for you and your agents.",
                AcadusWebHelpProvider.TOPIC_KNOWLEDGE_BASE
            ) {
                if (kb?.present == true) link("Open") { runAction("Acadus.KnowledgeBase.Open") }
                else link("Set up…") { runAction("Acadus.KnowledgeBase.SetUp") }
            }
            feature(
                AllIcons.Actions.Lightning, "AI agents", if (mcpOn) "MCP tools on" else "MCP Server plugin off",
                if (mcpOn) "Agents connected to the IDE's MCP server can use every Acadus action as acadus_* tools."
                else "Enable the bundled MCP Server plugin to give agents every Acadus action as acadus_* tools.",
                AcadusWebHelpProvider.TOPIC_AGENTS
            ) {
                if (mcpOn) link("MCP Server settings") { ShowSettingsUtil.getInstance().showSettingsDialog(project, "MCP Server") }
                link("Skill registry…") { runAction("Acadus.OpenSkillRegistry") }
            }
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
}
