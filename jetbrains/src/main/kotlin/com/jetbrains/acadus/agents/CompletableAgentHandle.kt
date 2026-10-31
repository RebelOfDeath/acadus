package com.jetbrains.acadus.agents

import com.intellij.openapi.progress.ProgressIndicator
import com.jetbrains.acadus.AcadusBundle
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The [AgentHandle] every engine can build on. The engine calls [emit] while the job runs and
 * [complete] once, and registers what stops its work with [onCancel]. Waiting, timeouts and
 * cancellation are implemented here once, so engines behave the same way.
 */
class CompletableAgentHandle(override val jobId: String) : AgentHandle {

    private val future = CompletableFuture<AgentResult>()
    private val events = CopyOnWriteArrayList<AgentEvent>()
    private val listeners = CopyOnWriteArrayList<AgentEventListener>()
    private val cancelRequested = AtomicBoolean(false)

    @Volatile
    private var cancelHook: (() -> Unit)? = null

    @Volatile
    private var stop: AgentStatus? = null

    /** Records [event] and passes it to every listener. */
    fun emit(event: AgentEvent) {
        events.add(event)
        listeners.forEach { runCatching { it.onEvent(event) } }
    }

    /** Ends the job. Only the first call counts. */
    fun complete(result: AgentResult) {
        future.complete(result)
    }

    /** Sets what [cancel] does. If a cancel was already requested the hook runs now. */
    fun onCancel(hook: () -> Unit) {
        cancelHook = hook
        if (cancelRequested.get()) runCatching(hook)
    }

    override fun addListener(listener: AgentEventListener) {
        listeners.add(listener)
        events.toList().forEach { runCatching { listener.onEvent(it) } }
    }

    override fun cancel() {
        if (stop == null) stop = AgentStatus.CANCELLED
        if (!cancelRequested.compareAndSet(false, true)) return
        cancelHook?.let { runCatching(it) }
    }

    override fun await(indicator: ProgressIndicator?, timeoutMs: Long?): AgentResult {
        val deadline = timeoutMs?.let { System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(it) }
        try {
            while (true) {
                try {
                    return applyStop(future.get(POLL_MS, TimeUnit.MILLISECONDS), timeoutMs)
                } catch (_: TimeoutException) {
                    // Not finished yet; fall through to the cancellation and deadline checks.
                }
                if (indicator?.isCanceled == true) {
                    stop = AgentStatus.CANCELLED
                    return stopAndCollect(timeoutMs)
                }
                if (deadline != null && System.nanoTime() >= deadline) {
                    stop = AgentStatus.TIMED_OUT
                    return stopAndCollect(timeoutMs)
                }
            }
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
            stop = AgentStatus.CANCELLED
            cancel()
            return applyStop(AgentResult(AgentStatus.CANCELLED), timeoutMs)
        }
    }

    private fun stopAndCollect(timeoutMs: Long?): AgentResult {
        cancel()
        val finished = try {
            future.get(GRACE_MS, TimeUnit.MILLISECONDS)
        } catch (_: Exception) {
            AgentResult(AgentStatus.FAILED)
        }
        return applyStop(finished, timeoutMs)
    }

    /** A job that did not succeed after we stopped it ended because we stopped it, whatever the engine saw. */
    private fun applyStop(result: AgentResult, timeoutMs: Long?): AgentResult {
        val reason = stop ?: return result
        if (result.status == AgentStatus.SUCCEEDED) return result
        val message = when (reason) {
            AgentStatus.TIMED_OUT -> AcadusBundle.message("agent.error.timedOut", ((timeoutMs ?: 0L) / 1000).toString())
            else -> AcadusBundle.message("agent.error.cancelled")
        }
        return result.copy(status = reason, error = message)
    }

    private companion object {
        const val POLL_MS = 100L
        const val GRACE_MS = 5_000L
    }
}
