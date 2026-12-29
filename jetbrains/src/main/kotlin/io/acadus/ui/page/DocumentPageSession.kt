package io.acadus.ui.page

import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.diagnostic.logger
import com.intellij.openapi.editor.Document
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.ScrollType
import com.intellij.openapi.editor.event.CaretEvent
import com.intellij.openapi.editor.event.CaretListener
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.editor.event.SelectionEvent
import com.intellij.openapi.editor.event.SelectionListener
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileDeleteEvent
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.openapi.vfs.newvfs.events.VFileMoveEvent
import com.intellij.openapi.vfs.newvfs.events.VFilePropertyChangeEvent
import io.acadus.engine.latex.TexFailure
import io.acadus.engine.tikz.TikzDropped
import io.acadus.engine.tikz.TikzGraphicsService
import io.acadus.engine.tikz.TikzImport
import io.acadus.engine.tikz.TikzWorkspace
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean

/** What a session asks of the IDE's windows and dialogs. Each call may come from a background thread. */
interface PageHostUi {
    /** The image files the person chose in a file dialog. Empty when cancelled. */
    fun pickImages(folder: Path): List<Path>

    fun error(message: String)

    /** Called on the EDT. */
    fun openSource(file: VirtualFile, from: Int?, to: Int?)

    /** Called on the EDT. */
    fun history(redo: Boolean)

    /** A field of the page that takes typing gained or lost the focus. Any thread. */
    fun textFocus(field: Boolean) {}

    /** The document's file is gone. Called on the EDT. */
    fun close()

    /** Whether a caret move in [editor] is the person's, and so selects in the page. */
    fun isUserEditor(editor: Editor): Boolean = editor.contentComponent.hasFocus()
}

/** A version of a document that only rises, also when the editor closes the document and opens it again. */
class DocumentVersions {
    private val seen = ConcurrentHashMap<String, Pair<String, Int>>()

    fun of(key: String, text: String): Int = seen.compute(key) { _, known ->
        if (known?.first == text) known else text to (known?.second ?: 0) + 1
    }!!.second
}

/**
 * The host of a page that edits one document. The document is the only truth: the page gets it in events and changes
 * it with requests that name the version they are based on. Independent of the embedded browser, which only carries
 * the messages. What the page is about is in the subclass.
 */
abstract class DocumentPageSession(
    protected val project: Project,
    val file: VirtualFile,
    val document: Document,
    private val versions: DocumentVersions,
    protected val workspace: TikzWorkspace,
    protected val graphicsService: TikzGraphicsService,
    private val pageUi: PageHostUi,
    private val send: (JsonObject) -> Unit,
    protected val background: Executor,
    private val onEdt: (Runnable) -> Unit,
) : Disposable {

    /** The page has the document, so changes are told to it. */
    @Volatile
    protected var opened = false

    @Volatile
    protected var disposed = false
        private set

    private val publishPending = AtomicBoolean()
    private val selectionPending = AtomicBoolean()
    private var selectingInSource = false

    private val path: Path? get() = file.fileSystem.getNioPath(file)

    /** The path services read: the file's own, or a stand-in in the project for a file that is not on disk. */
    protected val servicePath: Path get() = path ?: workspace.root.resolve(file.name)

    override fun dispose() {
        disposed = true
    }

    // ---- What the subclass says

    /** Sends the page everything it starts with. A background thread. */
    protected abstract fun sendOpen()

    /** Tells the page about the document. */
    protected abstract fun emitDocument(source: String = text())

    /** Tells the page about the document after it changed. EDT. */
    protected open fun documentChanged(source: String) = emitDocument(source)

    /** Another TeX file of the project changed on disk, or in an editor ([unsaved]). */
    protected abstract fun preambleFileChanged(unsaved: VirtualFile? = null)

    /** An image of the project changed on disk. */
    protected abstract fun imageFileChanged()

    /** Whether the page wants to know that the cursor is at [offset]. */
    protected open fun showsOffset(source: String, offset: Int): Boolean = true

    /** The page's `image` for an image that is now a file of the project. */
    protected abstract fun JsonObjectBuilder.importedImage(done: TikzImport.Done)

    // ---- Messages

    protected fun edt(work: () -> Unit) = onEdt { if (!disposed && !project.isDisposed) work() }

    protected fun emit(name: String, payload: JsonElement) {
        if (!disposed) send(PageMessages.event(name, payload))
    }

    protected fun refuse(id: Long, reason: String) {
        if (!disposed) send(PageMessages.failure(id, reason))
    }

    /** Answers request [id] with what [work] returns, or with its error. */
    protected fun answer(id: Long, work: () -> JsonElement) {
        val message = try {
            PageMessages.response(id, work())
        } catch (e: ProcessCanceledException) {
            throw e
        } catch (e: Exception) {
            LOG.warn("${javaClass.simpleName}: a request failed", e)
            PageMessages.failure(id, e.message ?: e.toString())
        }
        if (!disposed) send(message)
    }

    protected fun answerInBackground(id: Long, work: () -> JsonElement) = background.execute {
        if (!disposed && !project.isDisposed) answer(id, work)
    }

    /** The check and the edit run in one EDT task, so no other change can slip in. */
    protected fun answerOnEdt(id: Long, work: () -> JsonElement) = edt { answer(id, work) }

    // ---- The document

    protected fun text(): String = ReadAction.compute<String, RuntimeException> { document.text }

    protected fun version(text: String): Int = versions.of(file.url, text)

    val editable: Boolean get() = file.isValid && file.isWritable && document.isWritable

    protected data class Replacement(val range: PageRange, val text: String)

    /**
     * Replaces ranges of the version [baseVersion] as one undo step called [label]. Refused when the document is
     * another by now, or when the ranges overlap or leave the document. EDT.
     */
    protected fun applyChanges(baseVersion: Int, changes: List<Replacement>, label: String): JsonObject {
        fun refused(reason: String, stale: Boolean = false) = buildJsonObject {
            put("ok", false)
            put("stale", stale)
            put("reason", reason)
        }
        if (!editable) return refused("This file is read only.")
        val source = text()
        val sorted = changes.sortedWith(compareBy({ it.range.from }, { it.range.to }))
        if (baseVersion != version(source) || (sorted.maxOfOrNull { it.range.to } ?: 0) > source.length) {
            emitDocument(source)
            return refused("The document changed meanwhile.", stale = true)
        }
        if (sorted.zipWithNext().any { (a, b) -> a.range.to > b.range.from }) {
            return refused("The editor sent changes that overlap.")
        }
        // One command for each request: one undo step with its name. From the end, so that the offsets before stay.
        WriteCommandAction.writeCommandAction(project).withName(label).run<RuntimeException> {
            sorted.asReversed().forEach { document.replaceString(it.range.from, it.range.to, it.text) }
        }
        return buildJsonObject {
            put("ok", true)
            put("version", version(text()))
        }
    }

    /** Whether [target] is the file that holds the document, by any name. */
    protected fun isOwnFile(target: Path): Boolean {
        val own = servicePath.toAbsolutePath().normalize()
        return target.toAbsolutePath().normalize() == own ||
            (Files.exists(target) && Files.exists(own) && Files.isSameFile(target, own))
    }

    /** The fields of a compile that failed. */
    protected fun JsonObjectBuilder.failedCompile(failure: TexFailure) {
        put("ok", false)
        put("kind", failure.kind)
        putJsonArray("problems") {
            for (problem in failure.problems) add(buildJsonObject {
                put("message", problem.message)
                problem.line?.let { put("line", it) }
            })
        }
        failure.log?.let { put("log", it) }
    }

    // ---- Selection

    /** Selects [ranges] in the source editor, without telling the page. EDT. */
    protected fun selectInSource(ranges: List<PageRange>) {
        if (ranges.isEmpty()) return
        val editor = EditorFactory.getInstance().getEditors(document, project).firstOrNull() ?: return
        selectingInSource = true
        try {
            val length = document.textLength
            val carets = editor.caretModel
            carets.removeSecondaryCarets()
            ranges.forEachIndexed { i, range ->
                val from = range.from.coerceAtMost(length)
                val to = range.to.coerceAtMost(length)
                val caret = if (i == 0) carets.primaryCaret.also { it.moveToOffset(to) }
                else carets.addCaret(editor.offsetToVisualPosition(to), false) ?: return@forEachIndexed
                caret.setSelection(from, to)
            }
            editor.scrollingModel.scrollTo(editor.offsetToLogicalPosition(ranges[0].from.coerceAtMost(length)), ScrollType.MAKE_VISIBLE)
        } finally {
            selectingInSource = false
        }
    }

    /** Shows [offset] in the source editor, unless the person is working there. EDT. */
    protected fun scrollSourceTo(offset: Int) {
        val editor = EditorFactory.getInstance().getEditors(document, project).firstOrNull() ?: return
        if (pageUi.isUserEditor(editor)) return
        editor.scrollingModel.scrollTo(editor.offsetToLogicalPosition(offset.coerceAtMost(document.textLength)), ScrollType.MAKE_VISIBLE)
    }

    private fun sourceSelectionChanged(editor: Editor) {
        if (!opened || selectingInSource || editor.document !== document || editor.project != project) return
        if (!pageUi.isUserEditor(editor)) return
        if (!selectionPending.compareAndSet(false, true)) return
        // After the caret and the selection of one keystroke or click have both moved.
        edt {
            selectionPending.set(false)
            if (editor.isDisposed) return@edt
            val caret = editor.caretModel.primaryCaret
            val from = caret.selectionStart
            if (!showsOffset(text(), from)) return@edt
            emit("sourceSelection", buildJsonObject {
                put("range", buildJsonObject {
                    put("from", from)
                    put("to", caret.selectionEnd)
                })
            })
        }
    }

    /** Shows [from] to [to] in the source editor. EDT. */
    protected fun openInSource(from: Int?, to: Int?) {
        val length = document.textLength
        pageUi.openSource(file, from?.coerceAtMost(length), to?.coerceAtMost(length))
    }

    // ---- Watching

    protected fun listen() {
        val multicaster = EditorFactory.getInstance().eventMulticaster
        multicaster.addDocumentListener(object : DocumentListener {
            override fun documentChanged(event: DocumentEvent) {
                if (event.document === document) {
                    if (publishPending.compareAndSet(false, true)) edt { publish() }
                    return
                }
                // Unsaved changes of the preamble count, as they do for a compile.
                val changed = FileDocumentManager.getInstance().getFile(event.document) ?: return
                if (PREAMBLE_FILE.containsMatchIn(changed.name) && inProject(changed)) preambleFileChanged(changed)
            }
        }, this)
        multicaster.addCaretListener(object : CaretListener {
            override fun caretPositionChanged(event: CaretEvent) = sourceSelectionChanged(event.editor)
        }, this)
        multicaster.addSelectionListener(object : SelectionListener {
            override fun selectionChanged(e: SelectionEvent) = sourceSelectionChanged(e.editor)
        }, this)
        project.messageBus.connect(this).subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener {
            override fun after(events: List<VFileEvent>) {
                for (event in events) fileChanged(event)
            }
        })
    }

    private fun publish() {
        publishPending.set(false)
        if (!disposed && opened) documentChanged(text())
    }

    private fun inProject(changed: VirtualFile): Boolean =
        changed.fileSystem.getNioPath(changed)?.let { it.startsWith(workspace.root) } == true

    private fun fileChanged(event: VFileEvent) {
        if (event.file == file) {
            when {
                event is VFileDeleteEvent -> edt { pageUi.close() }
                event is VFileMoveEvent || (event is VFilePropertyChangeEvent && event.propertyName == VirtualFile.PROP_NAME) ->
                    background.execute { if (opened) sendOpen() }
                event is VFilePropertyChangeEvent && event.propertyName == VirtualFile.PROP_WRITABLE ->
                    background.execute { if (opened) sendOpen() }
            }
            return
        }
        if (!event.path.startsWith(workspace.root.toString())) return
        projectFileSaved(event.path)
    }

    /** A file of the project, other than the document, changed on disk. */
    protected open fun projectFileSaved(path: String) {
        when {
            PREAMBLE_FILE.containsMatchIn(path) -> preambleFileChanged()
            IMAGE_FILE.containsMatchIn(path) -> imageFileChanged()
        }
    }

    // ---- Images

    /** Lets the IDE see a file written next to it. */
    protected fun refresh(written: Path) {
        LocalFileSystem.getInstance().refreshAndFindFileByNioFile(written)?.refresh(true, false)
    }

    private fun imported(result: TikzImport): JsonObject = when (result) {
        is TikzImport.Done -> buildJsonObject {
            refresh(result.file)
            put("ok", true)
            put("image", buildJsonObject {
                importedImage(result)
                result.note?.let { put("note", it) }
            })
        }
        TikzImport.NeedsRaster -> buildJsonObject {
            put("ok", false)
            put("needsRaster", true)
            put("reason", "No program here turns this SVG into a PDF (rsvg-convert, inkscape or cairosvg).")
        }
        is TikzImport.Refused -> refusedImport(result.reason)
    }

    private fun refusedImport(reason: String) = buildJsonObject {
        put("ok", false)
        put("needsRaster", false)
        put("reason", reason)
    }

    private fun importBytes(name: String, data: ByteArray): TikzImport = try {
        graphicsService.importImage(servicePath, name, data, text())
    } catch (e: IOException) {
        TikzImport.Refused("The image could not be added: ${e.message ?: e}")
    }

    protected fun importImage(name: String, dataBase64: String): JsonObject {
        val limit = TikzGraphicsService.MAX_IMAGE_BYTES
        // Four characters carry three bytes: refuse a huge message before decoding it.
        if (dataBase64.length > limit / 3 * 4 + 8) {
            return refusedImport("The image is too large. Images up to ${limit / (1024 * 1024)} MB can be used.")
        }
        val data = try {
            Base64.getDecoder().decode(dataBase64)
        } catch (_: IllegalArgumentException) {
            return refusedImport("The editor sent no image.")
        }
        return imported(importBytes(name, data))
    }

    protected fun pickImages(): JsonElement = buildJsonArray {
        for (source in pageUi.pickImages(servicePath.parent)) add(importFile(source))
    }

    /** Images dragged in by their URI. Only files of the project are read. */
    protected fun importUris(uris: List<String>): JsonElement = buildJsonArray {
        for (uri in uris.take(MAX_DROPPED)) {
            add(
                when (val dropped = TikzDropped.resolve(uri, workspace.root)) {
                    is TikzDropped.Image -> importFile(dropped.file)
                    is TikzDropped.Refused -> refusedImport(dropped.reason)
                },
            )
        }
    }

    private fun importFile(source: Path): JsonObject {
        val name = source.fileName.toString()
        return try {
            if (Files.size(source) > TikzGraphicsService.MAX_IMAGE_BYTES) {
                refusedImport("$name is larger than ${TikzGraphicsService.MAX_IMAGE_BYTES / (1024 * 1024)} MB.")
            } else {
                when (val result = importBytes(name, Files.readAllBytes(source))) {
                    TikzImport.NeedsRaster -> refusedImport(
                        "No program here converts $name to PDF (rsvg-convert, inkscape or cairosvg). " +
                            "Drag it from the file manager onto the canvas to add it as a PNG.",
                    )
                    else -> imported(result)
                }
            }
        } catch (e: IOException) {
            refusedImport("$name could not be read: ${e.message ?: e}")
        }
    }

    protected companion object {
        const val MAX_DROPPED = 20
        val LOG = logger<DocumentPageSession>()
        val PREAMBLE_FILE = Regex("""\.(tex|sty|cls|tikz)$""", RegexOption.IGNORE_CASE)
        val IMAGE_FILE = Regex("""\.(png|jpe?g|pdf|eps|svg)$""", RegexOption.IGNORE_CASE)
    }
}
