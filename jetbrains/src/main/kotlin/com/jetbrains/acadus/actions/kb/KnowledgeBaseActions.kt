package com.jetbrains.acadus.actions.kb

import com.intellij.icons.AllIcons
import com.intellij.notification.NotificationAction
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.ActionPlaces
import com.intellij.openapi.actionSystem.ActionUiKind
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.actionSystem.ex.ActionUtil
import com.intellij.openapi.actionSystem.impl.SimpleDataContext
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileChooser.FileChooser
import com.intellij.openapi.fileChooser.FileChooserDescriptorFactory
import com.intellij.openapi.ide.CopyPasteManager
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.ProgressManager
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.intellij.ui.SimpleListCellRenderer
import com.intellij.openapi.vfs.VirtualFile
import com.jetbrains.acadus.adapters.kb.AcadusKbCli
import com.jetbrains.acadus.engine.AcadusProjectDetector
import com.jetbrains.acadus.engine.kb.HostedKb
import com.jetbrains.acadus.engine.kb.KbConnectionKind
import com.jetbrains.acadus.engine.kb.KnowledgeBasePlan
import com.jetbrains.acadus.engine.kb.KnowledgeBaseService
import com.jetbrains.acadus.engine.kb.KnowledgeBaseTool
import com.jetbrains.acadus.ui.kb.KnowledgeBaseTab
import java.awt.datatransfer.StringSelection
import java.io.File
import java.util.Locale
import javax.swing.Icon

// The IDE side of acadus-kb: setting a knowledge base up, opening it, and the paid operations
// (sync, add), which always show acadus-kb's own cost estimate before they spend anything.

private const val TITLE = "Literature Knowledge Base"

private fun notify(project: Project, content: String, type: NotificationType = NotificationType.INFORMATION, openAction: Boolean = false) {
    val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
    val notification = group.createNotification(TITLE, content, type)
    if (openAction) notification.addAction(NotificationAction.createSimpleExpiring("Open Knowledge Base") { KnowledgeBaseTab.open(project) })
    notification.notify(project)
}

private fun service(project: Project) = KnowledgeBaseService.getInstance(project)

private fun usd(amount: Double) = String.format(Locale.ROOT, "$%.2f", amount)

/** Runs [work] in the background and hands its outcome to [done] on the EDT; failures become a notification. */
private fun <T> background(project: Project, title: String, work: (ProgressIndicator) -> T, done: (T) -> Unit) {
    object : Task.Backgroundable(project, title, true) {
        override fun run(indicator: ProgressIndicator) {
            val result = runCatching { work(indicator) }
            ApplicationManager.getApplication().invokeLater({
                result.fold(onSuccess = done, onFailure = { error ->
                    if (error !is ProcessCanceledException) {
                        notify(project, error.message ?: error.toString(), NotificationType.ERROR)
                    }
                })
            }, project.disposed)
        }
    }.queue()
}

/**
 * True when acadus-kb is installed and recent enough; otherwise explains why, with the install
 * command on the clipboard if the user wants it. Runs `acadus-kb --version` once per session.
 */
private fun checkTool(project: Project): Boolean {
    val tool = ProgressManager.getInstance().runProcessWithProgressSynchronously<KnowledgeBaseTool, RuntimeException>(
        { service(project).tool() }, "Checking acadus-kb", false, project
    )
    val problem = tool.problem(service(project).needsServerFeatures()) ?: return true
    if (tool.executable == null) {
        val copy = Messages.showOkCancelDialog(project, problem, TITLE, "Copy Install Command", "Close", Messages.getInformationIcon())
        if (copy == Messages.OK) CopyPasteManager.getInstance().setContents(StringSelection(AcadusKbCli.INSTALL_COMMAND))
    } else {
        Messages.showWarningDialog(project, problem, TITLE)
    }
    return false
}

private fun confirmPlan(project: Project, what: String, plan: KnowledgeBasePlan, budget: Double): Boolean {
    val text = buildString {
        append(what).append("\n\n")
        append("Papers to add: ${plan.papers}\n")
        append("Cards to compute: ${plan.cards}\n")
        append("Estimated cost: ${usd(plan.estimatedCostUsd)} (this run stops starting model calls at ${usd(budget)})")
    }
    return Messages.showOkCancelDialog(project, text, TITLE, "Run", "Cancel", Messages.getQuestionIcon()) == Messages.OK
}

/** Creates a knowledge base in the project, or links an existing one, then connects agents to it. */
class SetUpKnowledgeBaseAction : DumbAwareAction("Set Up Literature Knowledge Base…", "Create or link an acadus-kb knowledge base for this project", AllIcons.Nodes.PpLib) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabled = e.project?.basePath != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        run(project)
    }

    companion object {
        fun run(project: Project) {
            val kb = service(project)
            if (kb.isPresent()) {
                KnowledgeBaseTab.open(project)
                return
            }
            if (!AcadusProjectDetector.isEnabled(kb.baseDir())) {
                val init = Messages.showOkCancelDialog(
                    project, "A knowledge base belongs to an Acadus project. Initialize this project first.",
                    TITLE, "Initialize…", "Cancel", Messages.getInformationIcon()
                )
                if (init == Messages.OK) {
                    ActionManager.getInstance().getAction("Acadus.InitializeProject")?.let { action ->
                        val event = AnActionEvent.createEvent(
                            SimpleDataContext.getProjectContext(project), action.templatePresentation.clone(),
                            ActionPlaces.UNKNOWN, ActionUiKind.NONE, null
                        )
                        ActionUtil.performAction(action, event)
                    }
                }
                return
            }
            if (!checkTool(project)) return
            val target = kb.displayPath()
            val choice = Messages.showDialog(
                project,
                "Start a knowledge base of the papers behind this project. acadus-kb turns them into a graph of " +
                    "concepts, claims, and open challenges that you can browse in an editor tab and that agents in " +
                    "this project can query.\n\nCreate a new one in $target, or link one you already have?",
                TITLE, arrayOf("Create in $target", "Link Existing…", "Cancel"), 0, Messages.getQuestionIcon()
            )
            when (choice) {
                0 -> background(project, "Creating the knowledge base", { indicator ->
                    kb.create(indicator)
                    connect(kb, indicator)
                }) { steps -> reportSetup(project, "Created a knowledge base in ${kb.displayPath()}.", steps) }
                1 -> {
                    val folder = FileChooser.chooseFile(
                        FileChooserDescriptorFactory.createSingleFolderDescriptor().withTitle("Choose the Knowledge Base Folder (with acadus-kb.toml)"),
                        project, null
                    ) ?: return
                    background(project, "Linking the knowledge base", { indicator ->
                        kb.link(File(folder.path))
                        connect(kb, indicator)
                    }) { steps -> reportSetup(project, "Linked the knowledge base at ${kb.displayPath()}.", steps) }
                }
            }
        }

        /** Connecting agents can fail on its own (no `claude` on PATH) without undoing the setup. */
        private fun connect(kb: KnowledgeBaseService, indicator: ProgressIndicator): Result<List<String>> =
            runCatching { kb.connectAgents(indicator) }

        private fun reportSetup(project: Project, done: String, agents: Result<List<String>>) {
            agents.fold(
                onSuccess = { notify(project, "$done Claude Code in this project now has the acadus-kb skill and MCP server.", openAction = true) },
                onFailure = { notify(project, "$done Connecting agents failed: ${it.message}. Use Connect Agents to Knowledge Base to retry.", NotificationType.WARNING, openAction = true) }
            )
        }
    }
}

class OpenKnowledgeBaseAction : DumbAwareAction("Open Knowledge Base", "Open the project's literature knowledge base in an editor tab", AllIcons.Nodes.PpLib) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabled = e.project?.basePath != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val kb = service(project)
        when {
            !kb.isPresent() -> SetUpKnowledgeBaseAction.run(project)
            // A hosted knowledge base is the server's own page; no acadus-kb install is involved.
            kb.connection().kind == KbConnectionKind.SERVER -> KnowledgeBaseTab.open(project)
            kb.connection().kind == KbConnectionKind.COMMAND -> Messages.showInfoMessage(
                project,
                "This project reaches its knowledge base through a command (${kb.connection().describe()}). The IDE tab needs a web server " +
                    "on this machine, which a command connection does not start. Sync, add, pull, and the agent tools work; to browse, " +
                    "open the web UI the container publishes in your browser, or switch to a local folder in Settings.",
                TITLE
            )
            checkTool(project) -> KnowledgeBaseTab.open(project)
        }
    }
}

/** Opens one of the hosted knowledge bases this project subscribes to (or its own, when hosted) in an editor tab. */
class OpenHostedKnowledgeBaseAction : DumbAwareAction(
    "Open Subscribed Knowledge Base…", "Open a shared knowledge base this project subscribes to, from its server", AllIcons.Nodes.PpLib
) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val project = e.project
        e.presentation.isEnabledAndVisible = project?.basePath != null && service(project).hostedKbs().isNotEmpty()
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val choices = service(project).hostedKbs()
        when (choices.size) {
            0 -> notify(project, "No shared knowledge bases are subscribed. Subscribe in Settings > Tools > Acadus > Literature Knowledge Base.", NotificationType.WARNING)
            1 -> KnowledgeBaseTab.open(project, hosted = choices.single())
            else -> JBPopupFactory.getInstance().createPopupChooserBuilder(choices)
                .setTitle("Open Knowledge Base")
                .setRenderer(SimpleListCellRenderer.create<HostedKb> { label, value, _ -> label.text = "${value.name} (${value.url})" })
                .setItemChosenCallback { KnowledgeBaseTab.open(project, hosted = it) }
                .createPopup().showInFocusCenter()
        }
    }
}

/** `acadus-kb pull`: refreshes the mirrors of the shared knowledge bases this project subscribes to. */
class PullKnowledgeBaseAction : DumbAwareAction(
    "Pull Subscribed Knowledge Bases", "Fetch the latest snapshot of every shared knowledge base this project subscribes to", AllIcons.Actions.Download
) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val project = e.project
        e.presentation.isEnabledAndVisible = project?.basePath != null && service(project).upstreams().isNotEmpty()
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        if (!checkTool(project)) return
        val kb = service(project)
        background(project, "Pulling subscribed knowledge bases", { kb.pull(null, it) }) { (res, pulls) ->
            val summary = pulls.joinToString("<br>") { p ->
                "${p.name}: ${p.status}" + (p.reason?.let { " (${it.replace("<", "&lt;")})" } ?: "")
            }
            if (res.ok) notify(project, "Pull finished.<br>$summary", openAction = false)
            else notify(project, "Pull did not finish for every subscription.<br>${summary.ifEmpty { res.failureMessage() }}", NotificationType.WARNING)
        }
    }
}

/**
 * Base for actions that only make sense once the project has a knowledge base. [forHosted] says
 * whether a hosted knowledge base (a server connection) supports the action: syncing and adding
 * run on the server there, so only connecting agents does.
 */
abstract class KnowledgeBaseAction(text: String, description: String, icon: Icon?, private val forHosted: Boolean = false) :
    DumbAwareAction(text, description, icon) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val project = e.project
        e.presentation.isEnabledAndVisible = project?.basePath != null && service(project).isPresent() &&
            (forHosted || service(project).connection().kind != KbConnectionKind.SERVER)
    }
}

class SyncKnowledgeBaseAction : KnowledgeBaseAction("Sync Knowledge Base", "Run acadus-kb sync over new and stale papers, after showing its cost", AllIcons.Actions.Execute) {

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        if (!checkTool(project)) return
        val kb = service(project)
        background(project, "Planning the knowledge base sync", { kb.planSync(it) }) { plan ->
            if (plan.papers == 0 && plan.cards == 0 && plan.estimatedCostUsd == 0.0) {
                notify(project, "The knowledge base is up to date; there is nothing to sync.")
                return@background
            }
            if (!confirmPlan(project, "Sync the knowledge base?", plan, kb.budget())) return@background
            background(project, "Syncing the knowledge base", { kb.sync(it) }) { res ->
                if (res.ok) notify(project, "Sync finished.", openAction = true)
                else notify(project, "Sync did not finish: ${res.failureMessage()}", NotificationType.ERROR)
            }
        }
    }
}

/** Adds the PDFs and .bib files selected in the Project view; likely duplicates are skipped. */
class AddToKnowledgeBaseAction : KnowledgeBaseAction("Add to Knowledge Base", "Add the selected PDFs or BibTeX files to the literature knowledge base", AllIcons.General.Add) {

    override fun update(e: AnActionEvent) {
        super.update(e)
        if (e.presentation.isEnabledAndVisible) e.presentation.isEnabledAndVisible = selected(e).isNotEmpty()
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val files = selected(e).map { it.path }
        if (files.isEmpty() || !checkTool(project)) return
        val kb = service(project)
        background(project, "Planning the addition", { kb.planAdd(files, it) }) { plan ->
            if (!confirmPlan(project, "Add ${files.size} file(s) to the knowledge base? Files that likely duplicate a paper already there are skipped.", plan, kb.budget())) return@background
            background(project, "Adding papers to the knowledge base", { kb.add(files, it) }) { res ->
                if (res.ok) notify(project, "Added the papers.", openAction = true)
                else notify(project, "Adding did not finish: ${res.failureMessage()}", NotificationType.ERROR)
            }
        }
    }

    private fun selected(e: AnActionEvent): List<VirtualFile> =
        e.getData(CommonDataKeys.VIRTUAL_FILE_ARRAY).orEmpty()
            .filter { !it.isDirectory && it.isInLocalFileSystem && it.extension?.lowercase() in setOf("pdf", "bib") }
}

class ConnectAgentsToKnowledgeBaseAction : KnowledgeBaseAction(
    "Connect Agents to Knowledge Base",
    "Give Claude Code in this project the acadus-kb skill and this knowledge base's MCP server", AllIcons.Nodes.Plugin,
    forHosted = true
) {

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        if (!checkTool(project)) return
        background(project, "Connecting agents to the knowledge base", { service(project).connectAgents(it) }) { steps ->
            notify(project, "Claude Code in this project now has the acadus-kb skill and MCP server:<br>" + steps.joinToString("<br>") { it.replace("<", "&lt;") })
        }
    }
}
