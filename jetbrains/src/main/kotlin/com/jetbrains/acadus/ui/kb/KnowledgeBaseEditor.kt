package com.jetbrains.acadus.ui.kb

import com.intellij.icons.AllIcons
import com.intellij.ide.BrowserUtil
import com.intellij.ide.ui.LafManagerListener
import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.ActionPlaces
import com.intellij.openapi.actionSystem.DefaultActionGroup
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.FileEditorPolicy
import com.intellij.openapi.fileEditor.FileEditorProvider
import com.intellij.openapi.fileEditor.FileEditorState
import com.intellij.openapi.fileEditor.FileEditorStateLevel
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.UserDataHolderBase
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.testFramework.LightVirtualFile
import com.intellij.ui.JBColor
import com.intellij.ui.components.JBLabel
import com.intellij.ui.jcef.JBCefApp
import com.intellij.ui.jcef.JBCefBrowser
import com.intellij.util.ui.JBUI
import com.intellij.util.ui.UIUtil
import com.jetbrains.acadus.adapters.kb.KbServers
import com.jetbrains.acadus.adapters.kb.KbWebServer
import com.jetbrains.acadus.engine.kb.HostedKb
import com.jetbrains.acadus.engine.kb.KnowledgeBaseService
import org.cef.browser.CefBrowser
import org.cef.browser.CefFrame
import org.cef.handler.CefLifeSpanHandlerAdapter
import org.cef.handler.CefLoadHandlerAdapter
import org.cef.handler.CefRequestHandlerAdapter
import org.cef.handler.CefResourceRequestHandler
import org.cef.handler.CefResourceRequestHandlerAdapter
import org.cef.misc.BoolRef
import org.cef.network.CefRequest
import java.awt.BorderLayout
import java.awt.FlowLayout
import java.beans.PropertyChangeListener
import javax.swing.JButton
import javax.swing.JComponent
import javax.swing.JPanel
import javax.swing.SwingConstants

/**
 * The editor-tab "file" for a project's knowledge base. Not on disk, so never restored on reopen.
 * [hosted] is set for a knowledge base on an org server, which has its own tab; null means the
 * project's local one.
 */
class KnowledgeBaseVirtualFile(title: String, @Volatile var route: String, val hosted: HostedKb? = null) : LightVirtualFile(title) {
    init {
        isWritable = false
    }
}

class KnowledgeBaseFileEditorProvider : FileEditorProvider, DumbAware {
    override fun accept(project: Project, file: VirtualFile): Boolean = file is KnowledgeBaseVirtualFile
    override fun createEditor(project: Project, file: VirtualFile): FileEditor = KnowledgeBaseEditor(project, file as KnowledgeBaseVirtualFile)
    override fun getEditorTypeId(): String = "acadus-knowledge-base"
    override fun getPolicy(): FileEditorPolicy = FileEditorPolicy.HIDE_DEFAULT_EDITOR
}

object KnowledgeBaseTab {

    /**
     * Opens a knowledge base in an editor tab, or focuses the open one, at [route]
     * (`paper/<id>`, `concept/<slug>`, `challenge/<slug>`, `review`, or empty for Today). With no
     * [hosted] it is the project's own: its local web server, or the hosted knowledge base of a
     * server connection. A [hosted] knowledge base (a subscription, say) gets a tab of its own.
     */
    fun open(project: Project, route: String = "", hosted: HostedKb? = null) {
        val service = KnowledgeBaseService.getInstance(project)
        val target = hosted ?: service.defaultHosted()
        val manager = FileEditorManager.getInstance(project)
        val existing = manager.openFiles.filterIsInstance<KnowledgeBaseVirtualFile>().firstOrNull { it.hosted?.url == target?.url }
        if (existing != null) {
            existing.route = route
            manager.openFile(existing, true)
            manager.getEditors(existing).filterIsInstance<KnowledgeBaseEditor>().forEach { it.navigate(route) }
            return
        }
        val name = target?.name ?: service.status().name
        manager.openFile(KnowledgeBaseVirtualFile(if (name != null) "Knowledge Base: $name" else "Knowledge Base", route, target), true)
    }
}

/**
 * The acadus-kb web UI in an embedded browser. A local knowledge base's server starts in the
 * background on first open; its token rides on an `X-Acadus-Token` header added for that
 * server's origin only, so the browser's shared cookie jar never mixes up two knowledge bases.
 * A hosted knowledge base is the org server's own UI at `<server>/kb/<slug>/`, and the personal
 * access token goes in an `Authorization: Bearer` header, again for that server's origin only
 * and only over https (or http to the local machine). A bearer request needs no CSRF token, so
 * the page's calls work as they are. Links leaving the origin open in the system browser, and
 * the page follows the IDE's light or dark theme.
 */
class KnowledgeBaseEditor(private val project: Project, private val file: KnowledgeBaseVirtualFile) : UserDataHolderBase(), FileEditor {

    private val root = JPanel(BorderLayout())
    private val content = JPanel(BorderLayout())

    /** How to reach and authenticate to what the tab shows. */
    private class Source(
        val ownsUrl: (String?) -> Boolean,
        val headerName: String,
        val headerValue: String,
        val entryUrl: (String) -> String,
        val externalUrl: String
    )

    @Volatile
    private var server: KbWebServer? = null
    @Volatile
    private var source: Source? = null
    @Volatile
    private var disposed = false
    private var browser: JBCefBrowser? = null

    init {
        // Labeled buttons: three bare icons, two of them look-alike arrows, said nothing.
        fun labeled(text: String, icon: javax.swing.Icon, run: (com.intellij.openapi.actionSystem.AnActionEvent) -> Unit) =
            DumbAwareAction.create(text, icon, run).apply {
                templatePresentation.putClientProperty(com.intellij.openapi.actionSystem.ex.ActionUtil.SHOW_TEXT_IN_TOOLBAR, true)
            }
        val actions = DefaultActionGroup(
            labeled("Sync", AllIcons.Actions.Execute) { e ->
                ActionManager.getInstance().getAction("Acadus.KnowledgeBase.Sync")?.let { com.intellij.openapi.actionSystem.ex.ActionUtil.performAction(it, e) }
            },
            labeled("Plan from idea", AllIcons.Actions.Lightning) { com.jetbrains.acadus.ui.implementation.ImplementationFlows.planFromIdea(project, currentIdeaId()) },
            labeled("Trajectory", AllIcons.Vcs.History) {
                currentIdeaId()?.let { com.jetbrains.acadus.ui.TrajectoryTab.open(project, it) }
                    ?: com.jetbrains.acadus.actions.trajectory.ShowIdeaTrajectoryAction.choose(project)
            },
            labeled("Reload", AllIcons.Actions.Refresh) { reload() },
            labeled("Open in Browser", AllIcons.General.Web) { source?.let { BrowserUtil.browse(it.externalUrl) } },
            labeled("Help", AllIcons.Actions.Help) {
                BrowserUtil.browse(com.jetbrains.acadus.settings.AcadusWebHelpProvider.urlFor(com.jetbrains.acadus.settings.AcadusWebHelpProvider.TOPIC_KNOWLEDGE_BASE))
            },
        )
        val toolbar = ActionManager.getInstance().createActionToolbar(ActionPlaces.EDITOR_TOOLBAR, actions, true)
        toolbar.targetComponent = root
        root.add(toolbar.component, BorderLayout.NORTH)
        root.add(content, BorderLayout.CENTER)
        start()

        ApplicationManager.getApplication().messageBus.connect(this)
            .subscribe(LafManagerListener.TOPIC, LafManagerListener { applyTheme() })
    }

    private fun start() {
        show(message("Starting the knowledge base…"))
        val hosted = file.hosted
        object : Task.Backgroundable(project, if (hosted != null) "Opening the hosted knowledge base" else "Starting the knowledge base", true) {
            override fun run(indicator: ProgressIndicator) {
                val service = KnowledgeBaseService.getInstance(project)
                // PasswordSafe and the sign-in check run here, off the EDT; the token then lives in the closure only.
                val started = runCatching {
                    if (hosted != null) hostedSource(hosted, service.hostedAccess(hosted))
                    else service.webServer(indicator).let { server -> this@KnowledgeBaseEditor.server = server; localSource(server) }
                }
                ApplicationManager.getApplication().invokeLater({
                    if (disposed) return@invokeLater
                    started.fold(onSuccess = { attach(it) }, onFailure = { show(failure(it.message ?: it.toString())) })
                }, project.disposed)
            }
        }.queue()
    }

    private fun localSource(server: KbWebServer) = Source(
        ownsUrl = { ownOrigin(server, it) }, headerName = TOKEN_HEADER, headerValue = server.token,
        entryUrl = { server.url(it) }, externalUrl = server.loginUrl()
    )

    private fun hostedSource(hosted: HostedKb, pat: String) = Source(
        ownsUrl = { KbServers.shouldSendToken(hosted.server, it) }, headerName = AUTHORIZATION_HEADER, headerValue = "Bearer $pat",
        entryUrl = { route -> hosted.url + "/#/" + route.trim().removePrefix("#").removePrefix("/") }, externalUrl = hosted.url + "/"
    )

    private fun attach(source: Source) {
        this.source = source
        if (!JBCefApp.isSupported()) {
            show(message("This IDE cannot show web pages in an editor tab.", "Open in Browser") { BrowserUtil.browse(source.externalUrl) })
            return
        }
        browser?.let { Disposer.dispose(it) }
        val browser = JBCefBrowser.createBuilder().build().also { Disposer.register(this, it) }
        this.browser = browser
        val client = browser.jbCefClient
        val withToken = object : CefResourceRequestHandlerAdapter() {
            override fun onBeforeResourceLoad(b: CefBrowser?, frame: CefFrame?, request: CefRequest): Boolean {
                request.setHeaderByName(source.headerName, source.headerValue, true)
                return false
            }
        }
        client.addRequestHandler(object : CefRequestHandlerAdapter() {
            override fun getResourceRequestHandler(
                b: CefBrowser?, frame: CefFrame?, request: CefRequest, isNavigation: Boolean, isDownload: Boolean,
                requestInitiator: String?, disableDefaultHandling: BoolRef?
            ): CefResourceRequestHandler? = if (source.ownsUrl(request.url)) withToken else null

            override fun onBeforeBrowse(b: CefBrowser?, frame: CefFrame?, request: CefRequest, userGesture: Boolean, isRedirect: Boolean): Boolean {
                val url = request.url ?: return false
                if (source.ownsUrl(url) || !(url.startsWith("http://") || url.startsWith("https://"))) return false
                BrowserUtil.browse(url)
                return true
            }
        }, browser.cefBrowser)
        client.addLifeSpanHandler(object : CefLifeSpanHandlerAdapter() {
            override fun onBeforePopup(b: CefBrowser?, frame: CefFrame?, targetUrl: String?, targetFrameName: String?): Boolean {
                if (targetUrl != null) BrowserUtil.browse(targetUrl)
                return true
            }
        }, browser.cefBrowser)
        client.addLoadHandler(object : CefLoadHandlerAdapter() {
            override fun onLoadEnd(b: CefBrowser?, frame: CefFrame?, httpStatusCode: Int) {
                if (frame?.isMain == true) applyTheme()
            }
        }, browser.cefBrowser)
        show(browser.component)
        browser.loadURL(source.entryUrl(file.route))
    }

    /** The idea the page shows (`#/x/ideation/idea/<id>`), or null when it shows something else. */
    private fun currentIdeaId(): String? =
        Regex("#/x/ideation/idea/(idea-[a-z0-9-]+-[a-z2-7]{6})").find(browser?.cefBrowser?.url.orEmpty())?.groupValues?.get(1)

    /** Moves the open page to [route] without reloading it; the UI routes on the hash. */
    fun navigate(route: String) {
        val browser = browser ?: return
        val hash = "#/" + route.trim().removePrefix("#").removePrefix("/")
        browser.cefBrowser.executeJavaScript("location.hash = ${jsString(hash)};", browser.cefBrowser.url, 0)
    }

    private fun reload() {
        val server = server
        val dead = if (file.hosted != null) browser == null else server == null || !server.isAlive
        if (dead) start() else browser?.cefBrowser?.reload()
    }

    private fun applyTheme() {
        val browser = browser ?: return
        val theme = if (JBColor.isBright()) "light" else "dark"
        browser.cefBrowser.executeJavaScript(
            "try { localStorage.setItem('acadus-theme', '$theme'); document.documentElement.dataset.theme = '$theme'; } catch (e) {}",
            browser.cefBrowser.url, 0
        )
    }

    private fun show(component: JComponent) {
        content.removeAll()
        content.add(component, BorderLayout.CENTER)
        content.revalidate()
        content.repaint()
    }

    private fun message(text: String, button: String? = null, onClick: (() -> Unit)? = null): JComponent {
        val panel = JPanel(FlowLayout(FlowLayout.CENTER)).apply { border = JBUI.Borders.empty(40) }
        panel.add(JBLabel(text, SwingConstants.CENTER).apply { foreground = UIUtil.getContextHelpForeground() })
        if (button != null && onClick != null) panel.add(JButton(button).apply { addActionListener { onClick() } })
        return panel
    }

    private fun failure(reason: String): JComponent =
        message("<html><body style='width: 480px'>The knowledge base did not ${if (file.hosted != null) "open" else "start"}: ${escape(reason)}</body></html>", "Retry") { start() }

    override fun getComponent(): JComponent = root
    override fun getPreferredFocusedComponent(): JComponent? = browser?.component
    override fun getName(): String = "Knowledge Base"
    override fun getState(level: FileEditorStateLevel): FileEditorState = FileEditorState.INSTANCE
    override fun setState(state: FileEditorState) {}
    override fun isModified(): Boolean = false
    override fun isValid(): Boolean = true
    override fun addPropertyChangeListener(listener: PropertyChangeListener) {}
    override fun removePropertyChangeListener(listener: PropertyChangeListener) {}
    override fun getFile(): VirtualFile = file

    /** Closing the tab lets go of the server, so a knowledge base nobody looks at costs nothing. */
    override fun dispose() {
        disposed = true
        // A hosted tab holds no local server, so closing it must not give up the project's lease on one.
        if (file.hosted == null && !project.isDisposed) KnowledgeBaseService.getInstance(project).releaseWebServer()
    }

    private companion object {
        const val TOKEN_HEADER = "X-Acadus-Token"
        const val AUTHORIZATION_HEADER = "Authorization"

        fun ownOrigin(server: KbWebServer, url: String?): Boolean =
            url != null && (url == server.origin || url.startsWith(server.origin + "/"))

        fun jsString(s: String): String = "'" + s.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n") + "'"

        fun escape(s: String): String = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    }
}
