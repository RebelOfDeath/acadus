package io.acadus.engine.tikz

import java.nio.file.Path
import java.util.concurrent.CopyOnWriteArrayList

/** Cancels the programs of one compile or conversion. */
class TikzCancel {
    @Volatile
    var isCancelled = false
        private set
    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    fun cancel() {
        isCancelled = true
        listeners.forEach { it() }
    }

    /** Runs [listener] on cancellation, at once when already cancelled. Returns the way to stop listening. */
    fun onCancel(listener: () -> Unit): () -> Unit {
        listeners.add(listener)
        if (isCancelled) listener()
        return { listeners.remove(listener) }
    }
}

data class TikzProcessResult(
    val exitCode: Int,
    val stdout: String = "",
    val timedOut: Boolean = false,
    val cancelled: Boolean = false,
    /** The program could not be started, for example because it is not installed. */
    val startError: Boolean = false,
    /** Why it was not permitted to start, to be told apart from a missing program. */
    val refusal: String? = null,
) {
    val succeeded get() = !timedOut && !cancelled && !startError && exitCode == 0
}

fun interface TikzProcessRunner {
    fun run(argv: List<String>, cwd: Path, env: Map<String, String>, timeoutMs: Long, cancel: TikzCancel): TikzProcessResult
}
