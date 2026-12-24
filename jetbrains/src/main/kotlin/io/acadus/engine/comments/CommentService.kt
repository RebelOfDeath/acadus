package io.acadus.engine.comments

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import io.acadus.engine.AcadusEvents
import java.io.File
import java.security.SecureRandom
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/** A comment cannot be written as asked; the message is for the person or the agent. */
class CommentException(message: String) : Exception(message)

/** Where a thread's text is now. Lines are 1-based. [current] is what stands there when the text was changed. */
data class ThreadPlace(val start: Int, val end: Int, val line: Int, val endLine: Int, val current: String? = null)

/** [place] is null when the text was removed, and [lost] then says why: `gone`, `ambiguous` or `no file`. */
data class LocatedThread(val thread: CommentThread, val place: ThreadPlace?, val lost: String?)

/** Open and resolved threads that have a message left, by file and place. */
class CommentList(val threads: List<LocatedThread>, val problems: List<CommentProblem>)

/**
 * The comment threads of a project's manuscript. Writes add one file each; nothing is changed or removed, and
 * nothing is committed. Call it from a background thread. TypeScript: `comments/CommentService.ts`.
 */
@Service(Service.Level.PROJECT)
class CommentService(private val project: Project) {

    private val root: File get() = File(project.basePath ?: throw CommentException("This project has no base directory on disk."))
    private val store get() = CommentStore(root)

    /** Every thread with a message left, placed in the documents as they are now. */
    fun list(file: String? = null): CommentList {
        if (project.basePath == null) return CommentList(emptyList(), emptyList())
        val problems = mutableListOf<CommentProblem>()
        val texts = HashMap<String, String?>()
        val located = store.read(problems).mapNotNull { files ->
            val thread = CommentReducer.reduce(files.id, files.events)
            if (thread == null && files.events.isNotEmpty()) {
                problems.add(CommentProblem("${CommentFormat.DIR}/${files.id}", "has no readable first comment"))
            }
            thread?.takeIf { !it.deleted && (file == null || it.anchor.file == file) }
        }.map { thread ->
            val path = thread.anchor.file
            if (path !in texts) texts[path] = read(path)
            placed(thread, texts[path])
        }
        val sorted = located.sortedWith(
            compareBy<LocatedThread> { it.thread.anchor.file }
                .thenBy { it.place?.start ?: Int.MAX_VALUE }
                .thenBy { it.thread.createdAt }
                .thenBy { it.thread.id }
        )
        return CommentList(sorted, problems)
    }

    fun thread(id: String): LocatedThread {
        val thread = CommentReducer.reduce(id, store.events(id)) ?: unknown(id)
        return placed(thread, read(thread.anchor.file))
    }

    /** Comment on a selection of a manuscript file: [start] and [end] are offsets in its document. */
    fun start(file: String, start: Int, end: Int, text: String, agent: Boolean = false): LocatedThread {
        val body = body(text)
        val anchor = CommentAnchoring.makeAnchor(file, manuscript(file), start, end)
            ?: throw CommentException("Select the text to comment on: at least one word, at most ${CommentFormat.MAX_QUOTE} characters.")
        if (store.read(mutableListOf()).size >= CommentFormat.MAX_THREADS) {
            throw CommentException("The project has ${CommentFormat.MAX_THREADS} comment threads, the most it can have.")
        }
        val event = event(CommentKind.COMMENT, author(agent), emptyList(), null).copy(text = body, anchor = anchor)
        write(event)
        return thread(event.thread)
    }

    /** Comment on a passage named by its words. [occurrence] picks one of several equal passages, from 1. */
    fun startAtQuote(file: String, quote: String, occurrence: Int?, text: String, agent: Boolean = false): LocatedThread {
        val places = CommentAnchoring.passages(manuscript(file), quote)
        val count = places.size
        if (count == 0) throw CommentException("$file does not contain that text. Pass it as the file has it.")
        val chosen = occurrence ?: if (count == 1) 1 else null
        val place = chosen?.let { places.getOrNull(it - 1) }
            ?: throw CommentException("$file has that text $count times. Pass occurrence, 1 to $count, or a longer quote.")
        return start(file, place.start, place.end, text, agent)
    }

    fun reply(thread: String, text: String, agent: Boolean = false): LocatedThread {
        val body = body(text)
        return append(thread, CommentKind.REPLY, agent) { _, _, event -> event.copy(text = body) }
    }

    /** Change the text of an own message. For people only. */
    fun edit(thread: String, message: String, text: String): LocatedThread {
        val body = body(text)
        return append(thread, CommentKind.EDIT) { state, author, event ->
            own(state, message, author)
            event.copy(target = message, text = body)
        }
    }

    /** Delete an own message. Its text stays in the Git history. For people only. */
    fun remove(thread: String, message: String): LocatedThread = append(thread, CommentKind.DELETE) { state, author, event ->
        own(state, message, author)
        event.copy(target = message)
    }

    /** For people only. */
    fun resolve(thread: String): LocatedThread = append(thread, CommentKind.RESOLVE) { _, _, event -> event }

    /** For people only. */
    fun reopen(thread: String): LocatedThread = append(thread, CommentKind.REOPEN) { _, _, event -> event }

    /** The Git `user.name` of the project, else the name of the operating system's user. */
    fun author(agent: Boolean = false): CommentAuthor {
        val fromGit = runCatching {
            val command = GeneralCommandLine("git", "config", "--get", "user.name").withWorkDirectory(root).withCharset(Charsets.UTF_8)
            val output = CapturingProcessHandler(command).runProcess(10_000)
            if (output.exitCode == 0 && !output.isTimeout) authorName(output.stdout) else ""
        }.getOrDefault("")
        val name = fromGit.ifEmpty { authorName(System.getProperty("user.name").orEmpty()) }
        return CommentAuthor(name.ifEmpty { "unknown" }, agent)
    }

    /** The text of [file] as the editor has it, with `\n` line ends, or null when it cannot be read. */
    private fun read(file: String): String? {
        if (!CommentFormat.isSafeRelativePath(file)) return null
        return ReadAction.compute<String?, RuntimeException> {
            val documents = FileDocumentManager.getInstance()
            val open = project.guessProjectDir()?.findFileByRelativePath(file)?.let { documents.getCachedDocument(it) }
                ?: LocalFileSystem.getInstance().findFileByIoFile(File(root, file))?.let { documents.getCachedDocument(it) }
            open?.text ?: File(root, file).takeIf { it.isFile }
                ?.let { runCatching { it.readText(Charsets.UTF_8).replace("\r\n", "\n") }.getOrNull() }
        }
    }

    private fun manuscript(file: String): String {
        if (!CommentFormat.isSafeRelativePath(file) || !COMMENTABLE.containsMatchIn(file)) {
            throw CommentException("Comments belong to a .tex file of the project, named relative to it.")
        }
        return read(file) ?: throw CommentException("$file cannot be read.")
    }

    private fun unknown(id: String): Nothing = throw CommentException("No comment thread has the id '${id.take(64)}'.")

    private fun body(text: String): String {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) throw CommentException("Write the text of the comment.")
        if (trimmed.length > CommentFormat.MAX_TEXT) throw CommentException("A comment has at most ${CommentFormat.MAX_TEXT} characters.")
        return trimmed
    }

    private fun own(thread: CommentThread, message: String, author: CommentAuthor) {
        val found = thread.messages.firstOrNull { it.id == message && !it.deleted }
            ?: throw CommentException("That message is not in the thread.")
        if (found.author.name != author.name) throw CommentException("Only ${found.author.name} can change that message.")
    }

    private fun append(
        id: String,
        kind: CommentKind,
        agent: Boolean = false,
        fill: (CommentThread, CommentAuthor, CommentEvent) -> CommentEvent
    ): LocatedThread {
        val events = store.events(id)
        val thread = CommentReducer.reduce(id, events) ?: unknown(id)
        if (events.size >= CommentFormat.MAX_EVENTS_PER_THREAD) throw CommentException("This thread is full. Start a new one.")
        val author = author(agent)
        write(fill(thread, author, event(kind, author, events, id)))
        return thread(id)
    }

    private fun event(kind: CommentKind, author: CommentAuthor, events: List<CommentEvent>, thread: String?): CommentEvent {
        // After everything the author has seen, also when another machine's clock runs ahead.
        val newest = events.maxOfOrNull { runCatching { Instant.parse(it.at).toEpochMilli() }.getOrDefault(0L) } ?: 0L
        val at = TIME.format(Instant.ofEpochMilli(maxOf(System.currentTimeMillis(), newest + 1)))
        val random = ByteArray(4).also(RANDOM::nextBytes).joinToString("") { "%02x".format(it) }
        val id = CommentFormat.eventId(at, random)
        return CommentEvent(id, thread ?: id, kind, at, author, CommentReducer.heads(events))
    }

    private fun write(event: CommentEvent) {
        val file = store.write(event)
        LocalFileSystem.getInstance().refreshIoFiles(listOf(file), true, false, null)
        val publish = Runnable {
            if (!project.isDisposed) project.messageBus.syncPublisher(AcadusEvents.TOPIC).commentsChanged()
        }
        val application = ApplicationManager.getApplication()
        if (application.isDispatchThread) publish.run() else application.invokeLater(publish)
    }

    private fun placed(thread: CommentThread, text: String?): LocatedThread {
        if (text == null) return LocatedThread(thread, null, "no file")
        val found = CommentAnchoring.locate(thread.anchor, text)
        val place = found.place ?: return LocatedThread(thread, null, found.lost)
        fun line(offset: Int) = 1 + (0 until offset).count { text[it] == '\n' }
        val current = if (place.changed) text.substring(place.start, place.end) else null
        return LocatedThread(thread, ThreadPlace(place.start, place.end, line(place.start), line(place.end - 1), current), null)
    }

    companion object {
        val COMMENTABLE = Regex("""\.(tex|ltx|tikz)$""", RegexOption.IGNORE_CASE)

        private val TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)
        private val RANDOM = SecureRandom()
        private val BRACKETED = Regex("<[^<>]*@[^<>]*>")
        private val EMAIL = Regex("""[^ <>()]+@[^ <>()]+\.[^ <>()]+""")
        private val CONTROLS = Regex("""\p{Cc}+""")

        /** A name without an email address: comment files are committed, and addresses do not belong in them. */
        fun authorName(raw: String): String = raw
            .replace(BRACKETED, "")
            .replace(EMAIL) { it.value.substringBefore('@') }
            .replace(CONTROLS, " ")
            .trim()
            .take(CommentFormat.MAX_NAME)
            .trim()
    }
}
