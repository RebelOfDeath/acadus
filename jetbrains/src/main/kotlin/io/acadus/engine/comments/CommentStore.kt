package io.acadus.engine.comments

import java.io.File
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.StandardCopyOption

/** A file that was left as it is and does not count; [file] is relative to the project. */
data class CommentProblem(val file: String, val reason: String)

class ThreadFiles(val id: String, val events: List<CommentEvent>)

/**
 * Reads and writes the event files of the project at [root]. It never changes or deletes one: a file it cannot
 * read is reported. Symbolic links are not followed. TypeScript: `comments/CommentStore.ts`.
 */
class CommentStore(private val root: File) {

    val folder = File(root, CommentFormat.DIR)

    private fun realFolder(file: File) = Files.isDirectory(file.toPath(), LinkOption.NOFOLLOW_LINKS)

    /** Names that start with a dot are temporary files of atomic writes and files of the operating system. */
    private fun children(file: File) = file.listFiles().orEmpty().filterNot { it.name.startsWith(".") }.sortedBy { it.name }

    fun read(problems: MutableList<CommentProblem>): List<ThreadFiles> {
        if (!realFolder(folder)) return emptyList()
        val folders = children(folder)
        val threads = folders.take(CommentFormat.MAX_THREADS).mapNotNull { child ->
            if (!realFolder(child) || !CommentFormat.isId(child.name)) {
                problems.add(CommentProblem("${CommentFormat.DIR}/${child.name}", "is not a thread folder"))
                null
            } else ThreadFiles(child.name, events(child.name, problems))
        }
        if (folders.size > CommentFormat.MAX_THREADS) {
            problems.add(CommentProblem(CommentFormat.DIR, "has more than ${CommentFormat.MAX_THREADS} threads"))
        }
        return threads
    }

    /** The events of one thread. */
    fun events(thread: String, problems: MutableList<CommentProblem> = mutableListOf()): List<CommentEvent> {
        if (!CommentFormat.isId(thread)) return emptyList()
        val dir = File(folder, thread)
        if (!realFolder(dir)) return emptyList()
        val files = children(dir)
        val events = files.take(CommentFormat.MAX_EVENTS_PER_THREAD).mapNotNull { file ->
            val where = "${CommentFormat.DIR}/$thread/${file.name}"
            fun skip(reason: String): CommentEvent? {
                problems.add(CommentProblem(where, reason))
                return null
            }
            val id = if (file.name.endsWith(".json")) file.name.removeSuffix(".json") else ""
            if (!Files.isRegularFile(file.toPath(), LinkOption.NOFOLLOW_LINKS) || !CommentFormat.isId(id)) {
                return@mapNotNull skip("is not a comment file")
            }
            if (file.length() > CommentFormat.MAX_FILE_BYTES) return@mapNotNull skip("is too large")
            val text = runCatching { file.readText(Charsets.UTF_8) }.getOrNull() ?: return@mapNotNull skip("cannot be read")
            val parsed = CommentFormat.parse(text, thread, id)
            parsed.event ?: skip(parsed.problem.orEmpty())
        }
        if (files.size > CommentFormat.MAX_EVENTS_PER_THREAD) {
            problems.add(CommentProblem("${CommentFormat.DIR}/$thread", "has more than ${CommentFormat.MAX_EVENTS_PER_THREAD} files"))
        }
        return events
    }

    /** Writes the event's file in one step and returns it. */
    fun write(event: CommentEvent): File {
        val dir = File(folder, event.thread)
        dir.mkdirs()
        val file = File(dir, "${event.id}.json")
        val temp = Files.createTempFile(dir.toPath(), ".", ".tmp")
        try {
            Files.writeString(temp, CommentFormat.format(event))
            try {
                Files.move(temp, file.toPath(), StandardCopyOption.ATOMIC_MOVE)
            } catch (_: AtomicMoveNotSupportedException) {
                Files.move(temp, file.toPath())
            }
        } finally {
            Files.deleteIfExists(temp)
        }
        return file
    }
}
