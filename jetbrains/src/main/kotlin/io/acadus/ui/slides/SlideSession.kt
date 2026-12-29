package io.acadus.ui.slides

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.editor.Document
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.util.Alarm
import com.intellij.util.concurrency.AppExecutorUtil
import io.acadus.engine.AcadusEvents
import io.acadus.engine.slides.SlideCompile
import io.acadus.engine.slides.SlideTemplateRefused
import io.acadus.engine.slides.SlideTemplateService
import io.acadus.engine.slides.SlideTex
import io.acadus.engine.tikz.TikzContext
import io.acadus.engine.tikz.TikzGraphicLocation
import io.acadus.engine.tikz.TikzGraphicsService
import io.acadus.engine.tikz.TikzImageFormats
import io.acadus.engine.tikz.TikzImport
import io.acadus.engine.tikz.TikzIo
import io.acadus.engine.tikz.TikzTex
import io.acadus.model.StaleStatus
import io.acadus.ui.page.IconMessages
import io.acadus.ui.page.DocumentPageSession
import io.acadus.ui.page.PageHostUi
import io.acadus.ui.page.PageRange
import io.acadus.ui.slides.SlideMessages.compiled
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import java.util.Base64
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicInteger

/** What a slide session asks of the IDE's windows and dialogs. Each call may come from a background thread. */
interface SlideHostUi : PageHostUi {
    /** Where to write an export. Null when cancelled. */
    fun chooseExportTarget(folder: Path, name: String, extension: String): Path?

    /** The name for a template, and whether it goes to the project (else it is the person's own). Null when cancelled. */
    fun askTemplate(suggested: String): TemplateName?

    /** A folder or a `.tex` file to add as a template. Null when cancelled. */
    fun chooseTemplateSource(): Path?

    /** Opens a file that the plugin wrote in the browser. */
    fun browse(file: Path): Boolean

    /** Called on the EDT. */
    fun editDiagram(file: VirtualFile, figureIndex: Int)

    data class TemplateName(val name: String, val inProject: Boolean)
}

/** The host of one slide editor: one deck. The same contract as the VS Code host (`extension/src/slides`). */
class SlideSession(
    project: Project,
    file: VirtualFile,
    document: Document,
    slide: Int,
    private val services: SlideServices,
    private val ui: SlideHostUi,
    send: (JsonObject) -> Unit,
    background: Executor = AppExecutorUtil.getAppExecutorService(),
    onEdt: (Runnable) -> Unit = { ApplicationManager.getApplication().invokeLater(it, ModalityState.nonModal()) },
) : DocumentPageSession(
    project, file, document, services.tikz.versions, services.tikz.workspace, services.tikz.graphics, ui, send, background, onEdt,
) {

    /** The slide the page shows, to open there again. */
    @Volatile
    var slide: Int = slide
        private set

    @Volatile
    private var context: TikzContext? = null

    /** The values the page has. */
    @Volatile
    private var values = JsonArray(emptyList())

    /** Another editor of the same deck compiles in its own lane. */
    private val lane = "editor ${LANES.incrementAndGet()}"

    private val preambleAlarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)
    private val filesAlarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)
    private val valuesAlarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)
    private val saveAlarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)

    init {
        services.sessions.add(this)
        listen()
        project.messageBus.connect(this).subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
            override fun graphRebuilt() = scheduleValues()
            override fun stalenessChanged(staleStatuses: List<StaleStatus>) = scheduleValues()
            override fun propagationCompleted() = scheduleValues()
        })
    }

    override fun dispose() {
        super.dispose()
        services.sessions.remove(this)
    }

    // ---- Messages

    /** A message from the page. Any thread. */
    fun receive(text: String) {
        if (disposed) return
        when (val message = SlideMessages.parse(text)) {
            null -> LOG.warn("Slide editor: a message of ${text.length} characters was refused")
            is SlideMessages.Message.Call -> call(message.id, message.request)
            SlideMessages.Message.Ready -> background.execute { sendOpen() }
            is SlideMessages.Message.Selection -> selected(message)
            is SlideMessages.Message.OpenSource -> edt { openInSource(message.range.from, message.range.to) }
            is SlideMessages.Message.EditDiagram -> edt { ui.editDiagram(file, message.figureIndex) }
            is SlideMessages.Message.TextFocus -> ui.textFocus(message.field)
            SlideMessages.Message.Undo -> edt { ui.history(redo = false) }
            SlideMessages.Message.Redo -> edt { ui.history(redo = true) }
            is SlideMessages.Message.SetSettings -> edt { saveSettings(message.settings) }
            is SlideMessages.Message.Exported -> LOG.info("Slide editor: ${message.summary}")
            is SlideMessages.Message.Error -> LOG.warn("Slide editor: ${message.message}")
        }
    }

    private fun call(id: Long, request: SlideMessages.Request) {
        when (request) {
            is SlideMessages.Request.ApplyChanges -> answerOnEdt(id) {
                applyChanges(request.baseVersion, request.changes.map { Replacement(it.range, it.text) }, request.label)
            }
            is SlideMessages.Request.Refused -> refuse(id, request.reason)
            else -> answerInBackground(id) {
                when (request) {
                    is SlideMessages.Request.Compile -> compile(request)
                    is SlideMessages.Request.ImportImage -> importImage(request.name, request.dataBase64)
                    is SlideMessages.Request.PickImages -> pickImages()
                    is SlideMessages.Request.ImportUris -> importUris(request.uris)
                    is SlideMessages.Request.ReadImage -> readImage(request.name)
                    is SlideMessages.Request.ListTemplates -> buildJsonArray { services.templates.list().forEach { add(SlideMessages.template(it)) } }
                    is SlideMessages.Request.ApplyTemplate -> applyTemplate(request.id)
                    is SlideMessages.Request.SaveTemplate -> templateAnswer(::saveTemplate)
                    is SlideMessages.Request.AddTemplate -> templateAnswer(::addTemplate)
                    is SlideMessages.Request.SaveFile -> JsonPrimitive(saveFile(request))
                    is SlideMessages.Request.Present -> JsonPrimitive(present(request.html))
                    is SlideMessages.Request.Icons -> IconMessages.answer(services.tikz.icons, request.request)
                    is SlideMessages.Request.ApplyChanges, is SlideMessages.Request.Refused -> error("handled above")
                }
            }
        }
    }

    private fun selected(message: SlideMessages.Message.Selection) {
        val moved = message.slide != slide
        slide = message.slide
        services.shown[file.url] = slide
        edt {
            if (message.ranges.isNotEmpty()) selectInSource(message.ranges)
            // The source follows the slide list, but never moves under the person who types in it.
            else if (moved) SlideTex.slides(text()).getOrNull(message.slide)?.let(::scrollSourceTo)
        }
    }

    // ---- The document

    private fun loadContext(): TikzContext = services.tikz.contexts.contextFor(servicePath, text()).also { context = it }

    /** The preamble of the file that inputs this one. Empty when the document has its own. */
    private fun outerPreamble(): String = context?.takeUnless { it.ownPreamble }?.preamble.orEmpty()

    override fun sendOpen() {
        if (disposed) return
        try {
            val context = loadContext()
            values = SlideMessages.values(services.values.values(context.rootDir))
            val source = text()
            opened = true
            emit("open", buildJsonObject {
                put("source", source)
                put("version", version(source))
                put("title", file.name)
                put("preamble", outerPreamble())
                put("editable", editable)
                put("settings", SlideMessages.settings(SlideSettingsStore.load()))
                put("values", values)
                put("slide", slide)
            })
        } catch (e: ProcessCanceledException) {
            throw e
        } catch (e: Exception) {
            LOG.warn("Slide editor: the deck could not be opened", e)
            ui.error("The slides could not be opened: ${e.message ?: e}")
        }
    }

    override fun emitDocument(source: String) {
        emit("document", buildJsonObject {
            put("source", source)
            put("version", version(source))
            put("preamble", outerPreamble())
        })
    }

    override fun documentChanged(source: String) {
        if (context?.ownPreamble != TikzTex.hasOwnPreamble(source)) schedulePreamble()
        emitDocument(source)
    }

    private fun saveSettings(settings: SlideMessages.Settings) {
        if (settings == SlideSettingsStore.load()) return
        SlideSettingsStore.save(settings)
        services.sessions.forEach { if (it.opened) it.emit("settings", SlideMessages.settings(settings)) }
    }

    /** Shows the slide at [offset] of the document, for a place chosen outside the page. EDT. */
    fun show(offset: Int) {
        slide = SlideTex.slideAt(text(), offset)
        if (opened) emit("sourceSelection", buildJsonObject {
            put("range", buildJsonObject {
                put("from", offset)
                put("to", offset)
            })
        })
    }

    // ---- Watching

    override fun preambleFileChanged(unsaved: VirtualFile?) {
        schedulePreamble()
        if (unsaved != null) saveInput(unsaved)
    }

    override fun imageFileChanged() = scheduleFiles()

    override fun projectFileSaved(path: String) {
        val changed = Path.of(path)
        val context = context ?: return
        if (changed in services.tikz.workspace.valuesFiles(context.rootDir)) return scheduleValues()
        if (PREAMBLE_FILE.containsMatchIn(path)) schedulePreamble()
        // Reading the text of a long deck is not for the thread that reports the files.
        background.execute {
            if (disposed || project.isDisposed) return@execute
            val text = (listOf(text(), context.inlined) + context.dependencies.map { it.content }).joinToString("\n")
            if (SlideTex.reads(text, servicePath, context.rootDir, changed)) scheduleFiles()
        }
    }

    /**
     * TeX reads what a deck inputs from disk, so a picture edited in the diagram editor shows on its slide only once it
     * is saved. Saves [input] when the deck names it and the typing has stopped.
     */
    private fun saveInput(input: VirtualFile) {
        if (disposed || !opened || !text().contains(input.nameWithoutExtension)) return
        saveAlarm.cancelAllRequests()
        saveAlarm.addRequest({
            edt {
                val documents = FileDocumentManager.getInstance()
                val document = if (input.isValid) documents.getCachedDocument(input) else null
                if (document != null && documents.isDocumentUnsaved(document)) documents.saveDocument(document)
            }
        }, SAVE_DELAY_MS)
    }

    private fun schedulePreamble() = schedule(preambleAlarm, PREAMBLE_DELAY_MS, ::refreshPreamble)

    private fun scheduleFiles() = schedule(filesAlarm, FILES_DELAY_MS) { if (opened) emit("filesChanged", JsonNull) }

    private fun scheduleValues() = schedule(valuesAlarm, VALUES_DELAY_MS, ::refreshValues)

    private fun schedule(alarm: Alarm, delay: Int, work: () -> Unit) {
        if (disposed) return
        alarm.cancelAllRequests()
        alarm.addRequest({ if (!disposed && !project.isDisposed) work() }, delay)
    }

    /** Sends the page a new preamble when it changed. A background thread. */
    fun refreshPreamble() {
        if (!opened) return
        val before = outerPreamble()
        try {
            loadContext()
            if (outerPreamble() != before) emitDocument()
        } catch (e: IOException) {
            LOG.warn("Slide editor: the preamble could not be read", e)
        }
    }

    /** Sends the page the generated values when one of them, or its freshness, changed. A background thread. */
    fun refreshValues() {
        if (!opened) return
        val rootDir = context?.rootDir ?: return
        val now = SlideMessages.values(services.values.values(rootDir))
        if (now == values) return
        values = now
        emit("values", buildJsonObject { put("values", now) })
    }

    // ---- Images

    override fun JsonObjectBuilder.importedImage(done: TikzImport.Done) {
        val size = TikzIo.readBytes(done.file)?.let { data -> TikzImageFormats.sniff(data)?.let { TikzImageFormats.naturalSize(it, data) } }
        put("path", done.path)
        put("widthCm", (size?.widthPt ?: DEFAULT_IMAGE_PT) / PT_PER_CM)
        put("heightCm", (size?.heightPt ?: DEFAULT_IMAGE_PT) / PT_PER_CM)
    }

    private fun readImage(name: String): JsonElement {
        val found = graphicsService.locate(servicePath, name, text()) as? TikzGraphicLocation.Found ?: return JsonNull
        if (Files.size(found.file) > TikzGraphicsService.MAX_IMAGE_BYTES) return JsonNull
        val data = TikzIo.readBytes(found.file) ?: return JsonNull
        val type = when (TikzImageFormats.sniff(data)) {
            TikzImageFormats.Kind.PNG -> "png"
            TikzImageFormats.Kind.JPG -> "jpeg"
            else -> return JsonNull
        }
        return buildJsonObject {
            put("dataBase64", Base64.getEncoder().encodeToString(data))
            put("type", type)
        }
    }

    // ---- TeX

    private fun compile(request: SlideMessages.Request.Compile): JsonObject = buildJsonObject {
        when (val result = services.compile.compile(servicePath, text(), request.source, request.scope, "$lane/${request.lane}")) {
            is SlideCompile.Done -> {
                put("ok", true)
                compiled(result.slides)
                put("durationMs", result.durationMs)
            }
            is SlideCompile.Failed -> {
                failedCompile(result.failure)
                result.partial?.let { put("partial", buildJsonObject { compiled(it) }) }
            }
        }
    }

    // ---- Templates

    private fun applyTemplate(id: String, attempt: Int = 0): JsonObject {
        fun refused(reason: String) = buildJsonObject {
            put("ok", false)
            put("stale", false)
            put("reason", reason)
        }
        if (!editable) return refused("This file is read only.")
        val source = text()
        val version = version(source)
        val applied = try {
            services.templates.apply(id, servicePath, source)
        } catch (e: SlideTemplateRefused) {
            return refused(e.message)
        }
        applied.copied.forEach(::refresh)
        // Only what differs is replaced, so that carets and markers elsewhere stay.
        val after = applied.source
        val prefix = source.commonPrefixWith(after).length
        val suffix = source.substring(prefix).commonSuffixWith(after.substring(prefix)).length
        val change = Replacement(PageRange(prefix, source.length - suffix), after.substring(prefix, after.length - suffix))
        var result: JsonObject? = null
        ApplicationManager.getApplication().invokeAndWait { result = applyChanges(version, listOf(change), "Change template") }
        // Someone typed while the template was read. Its files are there now, so another try is quick.
        if (result!!["stale"] == JsonPrimitive(true) && attempt < 3) return applyTemplate(id, attempt + 1)
        if (result!!["ok"] == JsonPrimitive(true) && applied.warnings.isNotEmpty()) ui.error(applied.warnings.joinToString("\n"))
        return result!!
    }

    /** A refusal is the answer of the request, which the page shows in its dialog. */
    private fun templateAnswer(work: () -> SlideTemplateService.Added?): JsonElement {
        val added = work() ?: return JsonNull
        if (added.notes.isNotEmpty()) ui.error(added.notes.joinToString("\n"))
        return SlideMessages.template(added.template)
    }

    private fun saveTemplate(): SlideTemplateService.Added? {
        val asked = ui.askTemplate(file.nameWithoutExtension) ?: return null
        return services.templates.add(servicePath, asked.inProject, asked.name, text())
    }

    /** A template from elsewhere is the person's own, so that every project has it. */
    private fun addTemplate(): SlideTemplateService.Added? = ui.chooseTemplateSource()?.let { services.templates.add(it, inProject = false) }

    // ---- Files

    private fun saveFile(request: SlideMessages.Request.SaveFile): Boolean {
        if (request.dataBase64.length > SlideMessages.MAX_FILE_BYTES / 3 * 4 + 8) throw IOException("The file is too large.")
        val data = try {
            Base64.getDecoder().decode(request.dataBase64)
        } catch (_: IllegalArgumentException) {
            throw IOException("The editor sent no file.")
        }
        val target = ui.chooseExportTarget(servicePath.parent, request.suggestedName, request.extension) ?: return false
        if (isOwnFile(target)) throw IOException("Choose another file: this one holds the slides.")
        TikzIo.writeAtomic(target, data)
        refresh(target)
        return true
    }

    /** One file for each deck, so that a reload in the browser shows the newest. */
    private fun present(html: String): Boolean {
        val name = TikzGraphicsService.sha(file.url.toByteArray()).take(24)
        val target = services.cacheDir.resolve("present").resolve("$name.html")
        TikzIo.writeAtomic(target, html.toByteArray())
        target.parent.toFile().listFiles().orEmpty().sortedByDescending { it.lastModified() }.drop(KEPT_PRESENTATIONS).forEach { it.delete() }
        return ui.browse(target)
    }

    private companion object {
        val LANES = AtomicInteger()
        const val PREAMBLE_DELAY_MS = 400
        const val FILES_DELAY_MS = 300
        const val VALUES_DELAY_MS = 300
        const val SAVE_DELAY_MS = 700
        const val KEPT_PRESENTATIONS = 20
        const val PT_PER_CM = 72.27 / 2.54

        /** Of an image without a readable size: about 5 cm. */
        const val DEFAULT_IMAGE_PT = 142.0
    }
}
