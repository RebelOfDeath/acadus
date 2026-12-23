package io.acadus.ui.tikz

import com.intellij.ide.BrowserUtil
import com.intellij.ide.ui.LafManagerListener
import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CustomShortcutSet
import com.intellij.openapi.actionSystem.KeyboardShortcut
import com.intellij.openapi.actionSystem.IdeActions
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.command.undo.DocumentReference
import com.intellij.openapi.command.undo.DocumentReferenceManager
import com.intellij.openapi.command.undo.DocumentReferenceProvider
import com.intellij.openapi.command.undo.UndoManager
import com.intellij.openapi.editor.colors.EditorColorsListener
import com.intellij.openapi.editor.colors.EditorColorsManager
import com.intellij.openapi.fileChooser.FileChooser
import com.intellij.openapi.fileChooser.FileChooserDescriptor
import com.intellij.openapi.fileChooser.FileChooserFactory
import com.intellij.openapi.fileChooser.FileSaverDescriptor
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.FileEditorPolicy
import com.intellij.openapi.fileEditor.FileEditorProvider
import com.intellij.openapi.fileEditor.FileEditorState
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.fileEditor.ex.FileEditorManagerEx
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.SystemInfo
import com.intellij.openapi.util.UserDataHolderBase
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.testFramework.LightVirtualFile
import com.intellij.ui.jcef.JBCefApp
import com.intellij.ui.jcef.JBCefBrowser
import com.intellij.ui.jcef.JBCefBrowserBase
import com.intellij.ui.jcef.JBCefClient
import com.intellij.ui.jcef.JBCefJSQuery
import io.acadus.ui.AcadusNotifications
import org.cef.browser.CefBrowser
import org.cef.browser.CefFrame
import org.cef.callback.CefCallback
import org.cef.handler.CefLifeSpanHandlerAdapter
import org.cef.handler.CefRequestHandlerAdapter
import org.cef.handler.CefResourceHandler
import org.cef.handler.CefResourceRequestHandler
import org.cef.handler.CefResourceRequestHandlerAdapter
import org.cef.misc.BoolRef
import org.cef.misc.IntRef
import org.cef.misc.StringRef
import org.cef.network.CefRequest
import org.cef.network.CefResponse
import java.awt.event.InputEvent
import java.awt.event.KeyEvent
import java.beans.PropertyChangeListener
import java.nio.file.Path
import java.security.SecureRandom
import java.util.Base64
import javax.swing.JComponent
import javax.swing.KeyStroke

/** The editor-tab "file" of the diagram of one source file. Not on disk, so never restored on reopen. */
class TikzDiagramVirtualFile(val source: VirtualFile, @Volatile var figureIndex: Int) : LightVirtualFile("${source.name} (diagram)") {
    init {
        isWritable = false
    }
}

class TikzDiagramEditorProvider : FileEditorProvider, DumbAware {
    override fun accept(project: Project, file: VirtualFile): Boolean = file is TikzDiagramVirtualFile
    override fun createEditor(project: Project, file: VirtualFile): FileEditor = TikzDiagramEditor(project, file as TikzDiagramVirtualFile)
    override fun getEditorTypeId(): String = "acadus-tikz-diagram"
    override fun getPolicy(): FileEditorPolicy = FileEditorPolicy.HIDE_DEFAULT_EDITOR
}

/**
 * The diagram editor in an editor tab: the page in JCEF, and [TikzSession] as its host. As a
 * [DocumentReferenceProvider] the tab makes the IDE's Undo and Redo act on the document of the picture.
 */
class TikzDiagramEditor(private val project: Project, private val tab: TikzDiagramVirtualFile) :
    UserDataHolderBase(), FileEditor, DocumentReferenceProvider {

    private val document = requireNotNull(FileDocumentManager.getInstance().getDocument(tab.source)) {
        "${tab.source.name} is not a text file"
    }
    // Once JCEF is running the native browser can exist before the query below is registered, and a query
    // registered late needs a pool that was set up before the browser.
    private val client = JBCefApp.getInstance().createClient().apply { setProperty(JBCefClient.Properties.JS_QUERY_POOL_SIZE, 1) }
    private val browser = JBCefBrowser.createBuilder().setClient(client).build()
    private val query = JBCefJSQuery.create(browser as JBCefBrowserBase)
    private val nonce = Base64.getEncoder().encodeToString(ByteArray(18).also { SecureRandom().nextBytes(it) })

    /** Whether a text field of the page has the focus. */
    @Volatile
    private var typing = false

    val session = TikzSession(
        project, tab.source, document, tab.figureIndex,
        TikzProjectService.getInstance(project).services, IdeUi(),
        send = { message -> execute("window.acadusHost && window.acadusHost.onmessage && window.acadusHost.onmessage($message);") },
    )

    init {
        // Disposal runs in reverse order of registration: the query, the browser, then its client.
        Disposer.register(this, client)
        Disposer.register(this, browser)
        Disposer.register(browser, query)
        Disposer.register(this, session)
        query.addHandler { message ->
            session.receive(message)
            null
        }
        serve()
        keepShortcutsInFields()
        keepCanvasShortcuts()
        val connection = ApplicationManager.getApplication().messageBus.connect(this)
        connection.subscribe(LafManagerListener.TOPIC, LafManagerListener { applyTheme() })
        connection.subscribe(EditorColorsManager.TOPIC, EditorColorsListener { applyTheme() })
        browser.loadURL(TikzPage.INDEX_URL)
    }

    /**
     * The IDE takes its shortcuts before the page sees them, and its Undo would act on the document while the
     * person types in a field. These actions shadow them on this component, only while a field has the focus,
     * and do the same thing in the field.
     */
    private fun keepShortcutsInFields() {
        val commands: List<Pair<String, (CefFrame) -> Unit>> = listOf(
            IdeActions.ACTION_UNDO to CefFrame::undo,
            IdeActions.ACTION_REDO to CefFrame::redo,
            IdeActions.ACTION_SELECT_ALL to CefFrame::selectAll,
            IdeActions.ACTION_COPY to CefFrame::copy,
            IdeActions.ACTION_CUT to CefFrame::cut,
            IdeActions.ACTION_PASTE to CefFrame::paste,
        )
        for ((id, command) in commands) {
            val shortcuts = ActionManager.getInstance().getAction(id)?.shortcutSet ?: continue
            object : DumbAwareAction() {
                override fun getActionUpdateThread() = ActionUpdateThread.EDT
                override fun update(e: AnActionEvent) {
                    e.presentation.isEnabled = typing
                }
                override fun actionPerformed(e: AnActionEvent) {
                    (browser.cefBrowser.focusedFrame ?: browser.cefBrowser.mainFrame)?.let(command)
                }
            }.registerCustomShortcutSet(shortcuts, browser.component, this)
        }
    }

    /**
     * The canvas's own shortcuts with Ctrl or Cmd. A keymap may give them to the IDE (Ctrl+D compares files),
     * so this component claims them and hands them to the page as the key press it would have had.
     */
    private fun keepCanvasShortcuts() {
        val modifier = if (SystemInfo.isMac) InputEvent.META_DOWN_MASK else InputEvent.CTRL_DOWN_MASK
        for ((key, codes) in CANVAS_KEYS) {
            for (shift in listOf(false, true)) {
                val strokes = codes.map { code ->
                    KeyboardShortcut(KeyStroke.getKeyStroke(code, modifier or if (shift) InputEvent.SHIFT_DOWN_MASK else 0), null)
                }
                object : DumbAwareAction() {
                    override fun getActionUpdateThread() = ActionUpdateThread.EDT
                    override fun update(e: AnActionEvent) {
                        e.presentation.isEnabled = !typing
                    }
                    override fun actionPerformed(e: AnActionEvent) {
                        execute(
                            "(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', " +
                                "{ key: '$key', ctrlKey: true, shiftKey: $shift, bubbles: true, cancelable: true }));",
                        )
                    }
                }.registerCustomShortcutSet(CustomShortcutSet(*strokes.toTypedArray()), browser.component, this)
            }
        }
    }

    private fun execute(script: String) {
        if (!browser.isDisposed) browser.cefBrowser.executeJavaScript(script, TikzPage.INDEX_URL, 0)
    }

    private fun applyTheme() {
        ApplicationManager.getApplication().invokeLater({ execute(TikzTheme.current().script()) }, ModalityState.any())
    }

    /** Answers the page's own files from the plugin, refuses every other request, and sends links outside. */
    private fun serve() {
        val index = TikzPage.html(nonce, tab.source.name, TikzTheme.current(), query.inject("message")).toByteArray()
        val own = object : CefResourceRequestHandlerAdapter() {
            override fun getResourceHandler(b: CefBrowser?, frame: CefFrame?, request: CefRequest): CefResourceHandler {
                val url = request.url.orEmpty()
                if (url == TikzPage.INDEX_URL) return BytesHandler(index, "text/html", nonce)
                val path = TikzPage.resourcePath(url)
                val bytes = path?.let { TikzPage.read(it) }
                return BytesHandler(bytes, path?.let { TikzPage.mimeType(it) } ?: "text/plain", nonce)
            }
        }
        val blocked = object : CefResourceRequestHandlerAdapter() {
            override fun onBeforeResourceLoad(b: CefBrowser?, frame: CefFrame?, request: CefRequest): Boolean = true
        }
        browser.jbCefClient.addRequestHandler(object : CefRequestHandlerAdapter() {
            override fun getResourceRequestHandler(
                b: CefBrowser?, frame: CefFrame?, request: CefRequest, isNavigation: Boolean, isDownload: Boolean,
                requestInitiator: String?, disableDefaultHandling: BoolRef?,
            ): CefResourceRequestHandler? {
                val url = request.url.orEmpty()
                return when {
                    TikzPage.isOwn(url) -> own
                    url.startsWith("data:") || url.startsWith("blob:") -> null
                    else -> blocked
                }
            }

            override fun onBeforeBrowse(b: CefBrowser?, frame: CefFrame?, request: CefRequest, userGesture: Boolean, isRedirect: Boolean): Boolean {
                val url = request.url.orEmpty()
                if (url == TikzPage.INDEX_URL) return false
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    if (!TikzPage.isOwn(url) && userGesture) BrowserUtil.browse(url)
                }
                return true
            }
        }, browser.cefBrowser)
        browser.jbCefClient.addLifeSpanHandler(object : CefLifeSpanHandlerAdapter() {
            override fun onBeforePopup(b: CefBrowser?, frame: CefFrame?, targetUrl: String?, targetFrameName: String?): Boolean {
                if (targetUrl != null && (targetUrl.startsWith("http://") || targetUrl.startsWith("https://"))) BrowserUtil.browse(targetUrl)
                return true
            }
        }, browser.cefBrowser)
    }

    /** One response from bytes in memory. Null bytes answer 404. */
    private class BytesHandler(private val bytes: ByteArray?, private val mimeType: String, private val nonce: String) : CefResourceHandler {
        private var offset = 0

        override fun processRequest(request: CefRequest, callback: CefCallback): Boolean {
            callback.Continue()
            return true
        }

        override fun getResponseHeaders(response: CefResponse, responseLength: IntRef, redirectUrl: StringRef) {
            response.status = if (bytes == null) 404 else 200
            response.mimeType = mimeType
            response.setHeaderByName("Content-Security-Policy", TikzPage.csp(nonce), true)
            response.setHeaderByName("X-Content-Type-Options", "nosniff", true)
            responseLength.set(bytes?.size ?: 0)
        }

        override fun readResponse(dataOut: ByteArray, bytesToRead: Int, bytesRead: IntRef, callback: CefCallback): Boolean {
            val data = bytes ?: return false
            if (offset >= data.size) return false
            val count = minOf(bytesToRead, data.size - offset)
            System.arraycopy(data, offset, dataOut, 0, count)
            offset += count
            bytesRead.set(count)
            return true
        }

        override fun cancel() {
            offset = bytes?.size ?: 0
        }
    }

    private inner class IdeUi : TikzHostUi {
        private fun <T> onEdt(compute: () -> T): T {
            var result: T? = null
            ApplicationManager.getApplication().invokeAndWait { result = compute() }
            @Suppress("UNCHECKED_CAST")
            return result as T
        }

        override fun confirm(title: String, message: String, confirmLabel: String): Boolean = onEdt {
            Messages.showOkCancelDialog(project, message, title, confirmLabel, Messages.getCancelButton(), Messages.getQuestionIcon()) == Messages.OK
        }

        override fun pickImages(folder: Path): List<Path> = onEdt {
            val descriptor = FileChooserDescriptor(true, false, false, false, false, true)
                .withTitle("Add to Diagram")
                .withFileFilter { it.extension?.lowercase() in IMAGE_EXTENSIONS }
            FileChooser.chooseFiles(descriptor, project, LocalFileSystem.getInstance().findFileByNioFile(folder))
                .mapNotNull { it.fileSystem.getNioPath(it) }
        }

        override fun chooseExportTarget(folder: Path, name: String, extension: String): Path? = onEdt {
            val descriptor = FileSaverDescriptor("Export Diagram", "", extension)
            val saver = FileChooserFactory.getInstance().createSaveFileDialog(descriptor, project)
            saver.save(LocalFileSystem.getInstance().findFileByNioFile(folder), name)?.file?.toPath()
        }

        override fun textFocus(field: Boolean) {
            typing = field
        }

        override fun error(message: String) = AcadusNotifications.tikzError(project, message)

        override fun openSource(file: VirtualFile, from: Int?, to: Int?) {
            val manager = FileEditorManagerEx.getInstanceEx(project)
            manager.windows.firstOrNull { it.isFileOpen(file) }?.let { manager.currentWindow = it }
            val editor = manager.openTextEditor(OpenFileDescriptor(project, file, from ?: -1), true) ?: return
            if (from != null && to != null && to > from) editor.selectionModel.setSelection(from, to)
        }

        override fun history(redo: Boolean) {
            val undo = UndoManager.getInstance(project)
            if (redo) {
                if (undo.isRedoAvailable(this@TikzDiagramEditor)) undo.redo(this@TikzDiagramEditor)
            } else if (undo.isUndoAvailable(this@TikzDiagramEditor)) {
                undo.undo(this@TikzDiagramEditor)
            }
        }

        override fun close() {
            FileEditorManager.getInstance(project).closeFile(tab)
        }
    }

    override fun getDocumentReferences(): Collection<DocumentReference> =
        listOf(DocumentReferenceManager.getInstance().create(document))

    override fun getComponent(): JComponent = browser.component
    override fun getPreferredFocusedComponent(): JComponent = browser.cefBrowser.uiComponent as? JComponent ?: browser.component
    override fun getName(): String = "Diagram"
    override fun setState(state: FileEditorState) {}
    override fun isModified(): Boolean = false
    override fun isValid(): Boolean = tab.source.isValid
    override fun addPropertyChangeListener(listener: PropertyChangeListener) {}
    override fun removePropertyChangeListener(listener: PropertyChangeListener) {}
    override fun getFile(): VirtualFile = tab

    override fun dispose() {}

    private companion object {
        val IMAGE_EXTENSIONS = setOf("png", "jpg", "jpeg", "pdf", "svg")

        /** `key` of the page's handler, and the key codes that type it. Undo, redo and the clipboard are not here. */
        val CANVAS_KEYS = listOf(
            "a" to listOf(KeyEvent.VK_A),
            "d" to listOf(KeyEvent.VK_D),
            "g" to listOf(KeyEvent.VK_G),
            "0" to listOf(KeyEvent.VK_0, KeyEvent.VK_NUMPAD0),
            "1" to listOf(KeyEvent.VK_1, KeyEvent.VK_NUMPAD1),
            "=" to listOf(KeyEvent.VK_EQUALS, KeyEvent.VK_PLUS, KeyEvent.VK_ADD),
            "-" to listOf(KeyEvent.VK_MINUS, KeyEvent.VK_SUBTRACT),
            "]" to listOf(KeyEvent.VK_CLOSE_BRACKET),
            "[" to listOf(KeyEvent.VK_OPEN_BRACKET),
        )
    }
}
