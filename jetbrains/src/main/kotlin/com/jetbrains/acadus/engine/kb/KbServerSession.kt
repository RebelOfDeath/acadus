package com.jetbrains.acadus.engine.kb

import com.jetbrains.acadus.adapters.kb.KbServerClient
import com.jetbrains.acadus.adapters.kb.KbServerKb
import com.jetbrains.acadus.adapters.kb.KbServerMe
import com.jetbrains.acadus.adapters.kb.KbServerResult
import com.jetbrains.acadus.adapters.kb.KbServers
import com.jetbrains.acadus.settings.KbServerCredentials
import com.jetbrains.acadus.settings.KbServerSettings

/**
 * Signing in to an org server: checks a token with `/api/me` and keeps [KbServerSettings] in step
 * with what the server said. A 401 flags the server as rejected and leaves the stored token where
 * it is, so the settings page can tell the user to replace it; a later success clears the flag.
 * Blocking, and PasswordSafe is read here, so call it off the EDT.
 */
object KbServerSession {

    /** Replaced in tests with one that talks to a local fake server. */
    @Volatile
    internal var client: KbServerClient = KbServerClient()

    /** Checks [pat] against [server] and records the outcome. */
    fun verify(server: String, pat: String): KbServerResult<KbServerMe> {
        val res = client.me(server, pat)
        when (res) {
            is KbServerResult.Ok -> KbServerSettings.signedIn(server, res.value.email)
            is KbServerResult.Rejected -> KbServerSettings.markRejected(server)
            else -> {}
        }
        return res
    }

    /** The token stored for [server], or a [KnowledgeBaseException] that says how to sign in. */
    fun requirePat(server: String): String =
        KbServerCredentials.resolvePat(server) ?: throw KnowledgeBaseException(
            "You are not signed in to $server. Enter an access token in Settings > Tools > Acadus > Literature Knowledge Base."
        )

    /** `/api/me` with the stored token; failures become a [KnowledgeBaseException] with the user-facing message. */
    fun me(server: String): KbServerMe =
        when (val res = verify(server, requirePat(server))) {
            is KbServerResult.Ok -> res.value
            else -> throw KnowledgeBaseException(res.problem() ?: "The server did not answer.")
        }

    /** The knowledge bases the stored token can read on [server]. */
    fun readable(server: String): List<KbServerKb> = me(server).kbs

    /** The address of the knowledge base [slug] on [server]. */
    fun kbUrl(server: String, slug: String): String = KbServers.kbUrl(server, slug)
}
