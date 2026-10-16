package com.jetbrains.acadus.adapters.kb

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList

/**
 * A stand-in for an acadus-kb org server's `/api/me`, on a free local port: a token in [tokens]
 * gets the account and the knowledge bases in [kbs]; any other gets 401, the way the real server
 * answers an unknown, revoked, or expired one. [requests] holds every request as
 * `PATH authorization-header`, so a test can see what was sent where.
 */
class FakeKbServer(
    private val tokens: Set<String> = setOf(GOOD_TOKEN),
    private val email: String = "alice@example.org",
    var kbs: List<Triple<String, String, String>> = listOf(
        Triple("hax", "HAX", "reader"), Triple("research-commons", "Research commons", "contributor")
    )
) : AutoCloseable {

    val requests = CopyOnWriteArrayList<String>()
    @Volatile
    var redirectTo: String? = null
    @Volatile
    var body: String? = null

    private val server: HttpServer = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { ex -> handle(ex) }
        start()
    }

    val url: String get() = "http://127.0.0.1:${server.address.port}"

    private fun handle(ex: HttpExchange) {
        val auth = ex.requestHeaders.getFirst("Authorization").orEmpty()
        requests += "${ex.requestURI.path} $auth"
        val (status, text) = when {
            redirectTo != null -> { ex.responseHeaders.add("Location", redirectTo!!); 302 to "" }
            ex.requestURI.path != "/api/me" -> 404 to """{"error":"not found"}"""
            auth.removePrefix("Bearer ") !in tokens -> 401 to """{"error":"invalid token"}"""
            body != null -> 200 to body!!
            else -> 200 to meJson()
        }
        val bytes = text.toByteArray()
        ex.responseHeaders.add("Content-Type", "application/json")
        ex.sendResponseHeaders(status, if (bytes.isEmpty()) -1 else bytes.size.toLong())
        if (bytes.isNotEmpty()) ex.responseBody.use { it.write(bytes) }
        ex.close()
    }

    private fun meJson(): String {
        val list = kbs.joinToString(",") { (slug, name, role) -> """{"slug":"$slug","name":"$name","kind":"shared","created_at":"2026-10-16T00:00:00Z","role":"$role"}""" }
        return """{"email":"$email","name":"Alice","admin":false,"via":"pat","csrf_token":null,"mode":"token","version":"2.0.0","token":{"kb_scoped":false,"read_only":false},"kbs":[$list]}"""
    }

    override fun close() = server.stop(0)

    companion object {
        const val GOOD_TOKEN = "acadus_pat_0123456789ab_secretsecretsecret"
    }
}
