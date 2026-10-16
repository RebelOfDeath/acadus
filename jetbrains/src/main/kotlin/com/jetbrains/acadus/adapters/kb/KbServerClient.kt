package com.jetbrains.acadus.adapters.kb

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration

/** A hosted knowledge base as `/api/me` lists it, with the signed-in person's role. */
data class KbServerKb(val slug: String, val name: String, val kind: String, val role: String)

/** Who a token signs in as, and what it can read. */
data class KbServerMe(
    val email: String,
    val name: String,
    val admin: Boolean,
    val version: String?,
    val readOnly: Boolean,
    val kbScoped: Boolean,
    val kbs: List<KbServerKb>
)

/** The outcome of a call to an org server. None of the messages ever contain the token. */
sealed class KbServerResult<out T> {
    data class Ok<T>(val value: T) : KbServerResult<T>()

    /** 401: the token is unknown, revoked, or expired (the server does not say which). */
    data class Rejected(val message: String) : KbServerResult<Nothing>()

    /** No answer: DNS, connection, TLS, or timeout. */
    data class Unreachable(val message: String) : KbServerResult<Nothing>()

    /** Any other answer. */
    data class Failed(val status: Int, val message: String) : KbServerResult<Nothing>()

    /** The text to show the user when the call did not succeed. */
    fun problem(): String? = when (this) {
        is Ok -> null
        is Rejected -> message
        is Unreachable -> message
        is Failed -> message
    }
}

@Serializable
private data class MeTokenDto(val kb_scoped: Boolean = false, val read_only: Boolean = false)

@Serializable
private data class KbDto(val slug: String = "", val name: String = "", val kind: String = "", val role: String = "")

@Serializable
private data class MeDto(
    val email: String = "",
    val name: String = "",
    val admin: Boolean = false,
    val version: String? = null,
    val token: MeTokenDto? = null,
    val kbs: List<KbDto> = emptyList()
)

@Serializable
private data class ErrorDto(val error: String? = null)

/**
 * The few calls the plugin makes to an acadus-kb org server directly (the rest goes through the
 * CLI): `GET /api/me`, which tells the settings page who the token is and which knowledge bases
 * it can read. Redirects are not followed, so a token is never forwarded to another host.
 */
open class KbServerClient {

    private val json = Json { ignoreUnknownKeys = true }

    private val client: HttpClient by lazy {
        HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NEVER).build()
    }

    /** `/api/me` for [serverUrl] with [pat]. Blocking: call it off the EDT. */
    open fun me(serverUrl: String, pat: String): KbServerResult<KbServerMe> {
        val server = KbServers.normalize(serverUrl) ?: return KbServerResult.Failed(0, KbServers.problem(serverUrl) ?: "That is not a server address.")
        KbServers.problem(server)?.let { return KbServerResult.Failed(0, it) }
        if (pat.isBlank()) return KbServerResult.Rejected("No access token is set for $server. Create one on the server's My tokens page.")
        val request = try {
            HttpRequest.newBuilder(URI("$server/api/me"))
                .GET()
                .header("Authorization", "Bearer $pat")
                .header("Accept", "application/json")
                .timeout(Duration.ofSeconds(20))
                .build()
        } catch (e: IllegalArgumentException) {
            return KbServerResult.Failed(0, "That is not a server address.")
        }
        val response = try {
            client.send(request, HttpResponse.BodyHandlers.ofString())
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
            return KbServerResult.Unreachable("The request was interrupted.")
        } catch (e: Exception) {
            return KbServerResult.Unreachable("Could not reach $server: ${e.javaClass.simpleName}${e.message?.let { ": $it" } ?: ""}")
        }
        return when (val status = response.statusCode()) {
            200 -> parseMe(response.body(), server)
            401 -> KbServerResult.Rejected(
                "$server rejected the access token: it may have expired or been revoked. Create a new one on the server's My tokens page and enter it in Settings."
            )
            in 300..399 -> KbServerResult.Failed(status, "$server redirected the request (HTTP $status). Check the address; it should be the server's own URL.")
            else -> KbServerResult.Failed(status, "$server answered HTTP $status${errorOf(response.body())?.let { ": $it" } ?: ""}.")
        }
    }

    private fun parseMe(body: String, server: String): KbServerResult<KbServerMe> = try {
        val me = json.decodeFromString<MeDto>(body)
        if (me.email.isBlank()) KbServerResult.Failed(200, "$server answered, but not like an acadus-kb server (no account in /api/me).")
        else KbServerResult.Ok(
            KbServerMe(
                me.email, me.name, me.admin, me.version, me.token?.read_only ?: false, me.token?.kb_scoped ?: false,
                me.kbs.filter { it.slug.isNotBlank() }.map { KbServerKb(it.slug, it.name.ifBlank { it.slug }, it.kind, it.role) }
            )
        )
    } catch (e: Exception) {
        KbServerResult.Failed(200, "$server answered, but not like an acadus-kb server.")
    }

    private fun errorOf(body: String): String? = runCatching { json.decodeFromString<ErrorDto>(body).error }.getOrNull()?.take(200)
}
