package com.jetbrains.acadus.adapters.kb

import com.intellij.execution.process.KillableProcessHandler
import com.intellij.execution.process.OSProcessUtil
import com.intellij.execution.process.ProcessEvent
import com.intellij.execution.process.ProcessListener
import com.intellij.openapi.Disposable
import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.logger
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.util.Key
import java.io.File
import java.net.ServerSocket
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.security.SecureRandom
import java.time.Duration
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap

/** A running `acadus-kb serve web` for one knowledge base, on its own port with its own token. */
class KbWebServer internal constructor(val root: File, val port: Int, val token: String, internal val handler: KillableProcessHandler) {
    val origin: String get() = "http://127.0.0.1:$port"

    /** A view of the single-page UI, such as `paper/<id>`, `concept/<slug>`, or `review`. */
    fun url(route: String = ""): String = "$origin/#/" + route.trim().removePrefix("#").removePrefix("/")

    /** For the system browser: the server trades the token for its per-port cookie and redirects. */
    fun loginUrl(): String = "$origin/?token=$token"

    val isAlive: Boolean get() = !handler.isProcessTerminated && !handler.isProcessTerminating
}

/**
 * One web server per knowledge base per IDE, shared by every open project that uses that
 * knowledge base and stopped when the last of them lets go. The first long-lived child process
 * in the plugin, so it owns the whole lifecycle: a free port picked here (never acadus-kb's
 * default 8421, which a user may be running by hand), a random token kept in memory only, a
 * readiness probe, and a process-tree kill on release and on IDE shutdown, since Ask and sync
 * jobs started from the UI spawn `claude` and `acadus-kb` children of their own.
 */
@Service(Service.Level.APP)
class KbWebServerRegistry : Disposable {

    private class Entry(var server: KbWebServer, var leases: Int)

    private val entries = ConcurrentHashMap<String, Entry>()
    private val locks = ConcurrentHashMap<String, Any>()

    /**
     * The server for [root], started if needed. Each project takes one lease; pass
     * [alreadyLeased] when the caller holds one already, so a restart after a crash does not
     * count it twice. Blocks until the server answers, which on a first start includes building
     * the knowledge base's index. [environment] goes to the server process only: it carries the
     * access tokens of the knowledge base's upstreams, which the web UI's Pull button needs.
     */
    fun acquire(
        root: File, executable: String, alreadyLeased: Boolean = false, indicator: ProgressIndicator? = null,
        environment: Map<String, String> = emptyMap()
    ): KbWebServer {
        val key = key(root)
        synchronized(locks.computeIfAbsent(key) { Any() }) {
            val entry = entries[key]
            if (entry != null && entry.server.isAlive) {
                if (!alreadyLeased) entry.leases++
                return entry.server
            }
            val server = start(File(key), executable, indicator, environment)
            if (entry != null) {
                entry.server = server
                if (!alreadyLeased) entry.leases++
            } else {
                entries[key] = Entry(server, 1)
            }
            return server
        }
    }

    fun release(key: String) {
        synchronized(locks.computeIfAbsent(key) { Any() }) {
            val entry = entries[key] ?: return
            entry.leases--
            if (entry.leases <= 0) {
                entries.remove(key)
                stop(entry.server)
            }
        }
    }

    /** For tests and status: the live server for [root], without starting or leasing one. */
    fun running(root: File): KbWebServer? = entries[key(root)]?.server?.takeIf { it.isAlive }

    internal fun leases(root: File): Int = entries[key(root)]?.leases ?: 0

    override fun dispose() {
        entries.values.forEach { stop(it.server) }
        entries.clear()
    }

    private fun start(root: File, executable: String, indicator: ProgressIndicator?, environment: Map<String, String>): KbWebServer {
        var lastFailure = ""
        repeat(START_ATTEMPTS) {
            val port = freePort()
            val token = newToken()
            val cmd = AcadusKbCli.commandLine(executable, root.path, listOf("serve", "web", "--port", port.toString(), "--token", token), root, environment = environment)
            val output = StringBuffer()
            val handler = KillableProcessHandler(cmd)
            handler.addProcessListener(object : ProcessListener {
                override fun onTextAvailable(event: ProcessEvent, outputType: Key<*>) {
                    if (output.length < 20_000) output.append(event.text)
                }
            })
            handler.startNotify()
            val server = KbWebServer(root, port, token, handler)
            try {
                if (awaitReady(server, indicator)) return server
            } catch (e: Throwable) {
                stop(server)
                throw e
            }
            stop(server)
            lastFailure = output.toString().trim()
            // Another process took the port between picking and binding: try a different one.
            if (!lastFailure.contains("address already in use", ignoreCase = true)) {
                throw IllegalStateException("The knowledge base's web server did not start" +
                    (if (lastFailure.isNotEmpty()) ": ${lastFailure.lines().takeLast(5).joinToString(" ")}" else "."))
            }
        }
        throw IllegalStateException("The knowledge base's web server could not bind a port: $lastFailure")
    }

    private fun awaitReady(server: KbWebServer, indicator: ProgressIndicator?): Boolean {
        val client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(1)).build()
        val request = HttpRequest.newBuilder(URI.create("${server.origin}/healthz")).timeout(Duration.ofSeconds(2)).GET().build()
        val deadline = System.currentTimeMillis() + READY_TIMEOUT_MS
        while (System.currentTimeMillis() < deadline) {
            indicator?.checkCanceled()
            if (server.handler.isProcessTerminated) return false
            val ok = runCatching { client.send(request, HttpResponse.BodyHandlers.discarding()).statusCode() == 200 }.getOrDefault(false)
            if (ok) return true
            Thread.sleep(250)
        }
        throw IllegalStateException("The knowledge base's web server did not answer within ${READY_TIMEOUT_MS / 1000} seconds.")
    }

    private fun stop(server: KbWebServer) {
        val handler = server.handler
        if (handler.isProcessTerminated) return
        runCatching { OSProcessUtil.killProcessTree(handler.process) }.onFailure { LOG.warn("Could not kill the acadus-kb web server's process tree", it) }
        handler.destroyProcess()
    }

    companion object {
        private val LOG = logger<KbWebServerRegistry>()
        private const val START_ATTEMPTS = 3
        private const val READY_TIMEOUT_MS = 120_000L
        private val random = SecureRandom()

        /** Projects that reach one folder by different paths (symlinks, `..`) share its server. */
        fun key(root: File): String = runCatching { root.canonicalPath }.getOrDefault(root.absolutePath)

        private fun freePort(): Int = ServerSocket(0).use { it.localPort }

        private fun newToken(): String {
            val bytes = ByteArray(24).also { random.nextBytes(it) }
            return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        }
    }
}
