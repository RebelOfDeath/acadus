package io.acadus.ui.page

import com.intellij.ide.BrowserUtil
import com.intellij.ide.ui.LafManagerListener
import com.intellij.openapi.Disposable
import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CustomShortcutSet
import com.intellij.openapi.actionSystem.KeyboardShortcut
import com.intellij.openapi.actionSystem.IdeActions
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.editor.colors.EditorColorsListener
import com.intellij.openapi.editor.colors.EditorColorsManager
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.SystemInfo
import com.intellij.ui.jcef.JBCefApp
import com.intellij.ui.jcef.JBCefBrowser
import com.intellij.ui.jcef.JBCefBrowserBase
import com.intellij.ui.jcef.JBCefClient
import com.intellij.ui.jcef.JBCefJSQuery
import com.intellij.util.Alarm
import io.acadus.ui.tikz.TikzTheme
import kotlinx.serialization.json.JsonObject
import org.cef.browser.CefBrowser
import org.cef.browser.CefFrame
import org.cef.callback.CefCallback
import org.cef.handler.CefLifeSpanHandlerAdapter
import org.cef.handler.CefRequestHandlerAdapter
import org.cef.handler.CefResourceHandler
import org.cef.handler.CefResourceHandlerAdapter
import org.cef.handler.CefResourceRequestHandler
import org.cef.handler.CefResourceRequestHandlerAdapter
import org.cef.misc.BoolRef
import org.cef.misc.IntRef
import org.cef.misc.StringRef
import org.cef.network.CefRequest
import org.cef.network.CefResponse
import java.awt.event.InputEvent
import java.awt.event.KeyEvent
import java.security.SecureRandom
import java.util.Base64
import javax.swing.JComponent
import javax.swing.KeyStroke

/**
 * An [EditorPage] in the embedded browser: it serves the page's files, carries the messages both ways, keeps the IDE's
 * theme, and gives the page the shortcuts that are its own. Disposed with [parent].
 *
 * @param canvasKeys `key` of the page's handler for a shortcut with Ctrl or Cmd, and the key codes that type it. Undo,
 *   redo and the clipboard are not among them.
 * @param richText whether the page has a text field that handles Undo, Redo, Select All and formatting itself, and
 *   edits that Save has to wait for.
 */
class EditorPageView(
    private val page: EditorPage,
    private val title: String,
    private val canvasKeys: List<Pair<String, List<Int>>>,
    private val parent: Disposable,
    private val richText: Boolean = false,
) {
    // Once JCEF is running the native browser can exist before the query below is registered, and a query
    // registered late needs a pool that was set up before the browser.
    private val client = JBCefApp.getInstance().createClient().apply { setProperty(JBCefClient.Properties.JS_QUERY_POOL_SIZE, 1) }
    private val browser = JBCefBrowser.createBuilder().setClient(client).build()
    private val query = JBCefJSQuery.create(browser as JBCefBrowserBase)
    private val nonce = Base64.getEncoder().encodeToString(ByteArray(18).also { SecureRandom().nextBytes(it) })

    /** Whether a text field of the page has the focus. */
    @Volatile
    var typing = false

    val component: JComponent get() = browser.component
    val focusedComponent: JComponent get() = browser.cefBrowser.uiComponent as? JComponent ?: browser.component

    init {
        // Disposal runs in reverse order of registration: what uses this view, the query, the browser, then its client.
        Disposer.register(parent, client)
        Disposer.register(parent, browser)
        Disposer.register(browser, query)
    }

    /** Loads the page. [receive] gets each message it sends, on a thread of the browser. */
    fun start(receive: (String) -> Unit) {
        query.addHandler { message ->
            receive(message)
            null
        }
        serve()
        keepShortcutsInFields()
        keepCanvasShortcuts()
        if (richText) keepRichTextShortcuts()
        val connection = ApplicationManager.getApplication().messageBus.connect(parent)
        connection.subscribe(LafManagerListener.TOPIC, LafManagerListener { applyTheme() })
        connection.subscribe(EditorColorsManager.TOPIC, EditorColorsListener { applyTheme() })
        browser.loadURL(page.indexUrl)
    }

    fun send(message: JsonObject) =
        execute("window.acadusHost && window.acadusHost.onmessage && window.acadusHost.onmessage($message);")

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
                    val native = { (browser.cefBrowser.focusedFrame ?: browser.cefBrowser.mainFrame)?.let(command) }
                    val key = RICH_TEXT_KEYS[id].takeIf { richText }
                    if (key == null) native() else execute(richTextKey(key.first, key.second, fallback = key.third))
                }
            }.registerCustomShortcutSet(shortcuts, browser.component, parent)
        }
    }

    /**
     * The canvas's own shortcuts with Ctrl or Cmd. A keymap may give them to the IDE (Ctrl+D compares files),
     * so this component claims them and hands them to the page as the key press it would have had. With Shift only
     * the ones that mean something there are claimed: Ctrl+Shift+A stays Find Action.
     */
    private fun keepCanvasShortcuts() {
        val modifier = if (SystemInfo.isMac) InputEvent.META_DOWN_MASK else InputEvent.CTRL_DOWN_MASK
        for ((key, codes) in canvasKeys) {
            for (shift in if (key in SHIFTED_KEYS) listOf(false, true) else listOf(false)) {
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
                }.registerCustomShortcutSet(CustomShortcutSet(*strokes.toTypedArray()), browser.component, parent)
            }
        }
    }

    /** Formatting keys while a rich text field has the focus, and Save, which first asks the page for what is typed. */
    private fun keepRichTextShortcuts() {
        val modifier = if (SystemInfo.isMac) InputEvent.META_DOWN_MASK else InputEvent.CTRL_DOWN_MASK
        for ((key, code) in listOf("b" to KeyEvent.VK_B, "i" to KeyEvent.VK_I, "u" to KeyEvent.VK_U)) {
            object : DumbAwareAction() {
                override fun getActionUpdateThread() = ActionUpdateThread.EDT
                override fun update(e: AnActionEvent) {
                    e.presentation.isEnabled = typing
                }
                override fun actionPerformed(e: AnActionEvent) = execute(richTextKey(key, shift = false, fallback = null))
            }.registerCustomShortcutSet(CustomShortcutSet(KeyStroke.getKeyStroke(code, modifier)), browser.component, parent)
        }
        val save = ActionManager.getInstance().getAction("SaveAll") ?: return
        val alarm = Alarm(Alarm.ThreadToUse.SWING_THREAD, parent)
        object : DumbAwareAction() {
            override fun getActionUpdateThread() = ActionUpdateThread.EDT
            override fun actionPerformed(e: AnActionEvent) {
                execute("window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));")
                alarm.addRequest({ FileDocumentManager.getInstance().saveAllDocuments() }, SAVE_DELAY_MS)
            }
        }.registerCustomShortcutSet(save.shortcutSet, browser.component, parent)
    }

    /** Presses a key with Ctrl or Cmd in the rich text field. In any other field runs the browser's command [fallback]. */
    private fun richTextKey(key: String, shift: Boolean, fallback: String?): String {
        val modifier = if (SystemInfo.isMac) "metaKey" else "ctrlKey"
        val press = "field.dispatchEvent(new KeyboardEvent('keydown', " +
            "{ key: '$key', $modifier: true, shiftKey: $shift, bubbles: true, cancelable: true }))"
        val otherwise = fallback?.let { "else document.execCommand('$it');" }.orEmpty()
        return "{ const field = document.activeElement; if (field && field.isContentEditable) $press; $otherwise }"
    }

    private fun execute(script: String) {
        if (!browser.isDisposed) browser.cefBrowser.executeJavaScript(script, page.indexUrl, 0)
    }

    private fun applyTheme() {
        ApplicationManager.getApplication().invokeLater({ execute(TikzTheme.current().script()) }, ModalityState.any())
    }

    /** Answers the page's own files from the plugin, refuses every other request, and sends links outside. */
    private fun serve() {
        val index = page.html(nonce, title, TikzTheme.current(), query.inject("message")).toByteArray()
        val policy = page.csp(nonce)
        val own = object : CefResourceRequestHandlerAdapter() {
            override fun getResourceHandler(b: CefBrowser?, frame: CefFrame?, request: CefRequest): CefResourceHandler {
                val url = request.url.orEmpty()
                if (url == page.indexUrl) return BytesHandler(index, "text/html", policy)
                val path = page.resourcePath(url)
                val bytes = path?.let { page.read(it) }
                return BytesHandler(bytes, path?.let { page.mimeType(it) } ?: "text/plain", policy)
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
                    page.isOwn(url) -> own
                    url.startsWith("data:") || url.startsWith("blob:") -> null
                    else -> blocked
                }
            }

            override fun onBeforeBrowse(b: CefBrowser?, frame: CefFrame?, request: CefRequest, userGesture: Boolean, isRedirect: Boolean): Boolean {
                val url = request.url.orEmpty()
                if (url == page.indexUrl) return false
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    if (!page.isOwn(url) && userGesture) BrowserUtil.browse(url)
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

    /**
     * One response from bytes in memory. Null bytes answer 404. It extends the adapter because the browser of 2026.3 calls
     * `open` and `read` first, which do not exist in 2025.3. The adapter there answers them with the calls below.
     */
    private class BytesHandler(private val bytes: ByteArray?, private val mimeType: String, private val policy: String) : CefResourceHandlerAdapter() {
        private var offset = 0

        override fun processRequest(request: CefRequest, callback: CefCallback): Boolean {
            callback.Continue()
            return true
        }

        override fun getResponseHeaders(response: CefResponse, responseLength: IntRef, redirectUrl: StringRef) {
            response.status = if (bytes == null) 404 else 200
            response.mimeType = mimeType
            response.setHeaderByName("Content-Security-Policy", policy, true)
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

    private companion object {
        /** Canvas keys that do something else, or are typed, with Shift. */
        val SHIFTED_KEYS = setOf("[", "]", "=", "g")

        /** Long enough for an edit of the page to reach the document. */
        const val SAVE_DELAY_MS = 250

        /** The key of an IDE action in a rich text field, whether with Shift, and the browser's command for other fields. */
        val RICH_TEXT_KEYS = mapOf(
            IdeActions.ACTION_UNDO to Triple("z", false, "undo"),
            IdeActions.ACTION_REDO to Triple("z", true, "redo"),
            IdeActions.ACTION_SELECT_ALL to Triple("a", false, "selectAll"),
        )
    }
}
