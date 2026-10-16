package com.jetbrains.acadus.settings

import com.intellij.credentialStore.CredentialAttributes
import com.intellij.credentialStore.generateServiceName
import com.intellij.ide.passwordSafe.PasswordSafe
import com.jetbrains.acadus.adapters.kb.KbServers

/**
 * Personal access tokens for acadus-kb org servers, in PasswordSafe the way [OverleafCredentials]
 * keeps Overleaf tokens: service "Acadus", key `acadus.kb.pat:<server url>`. One token per
 * server address, shared by every project that signs in to it. A token is never written to a
 * project file, a setting, a log, or a command line; processes that need one get it through an
 * environment variable (see `KnowledgeBaseService`).
 *
 * PasswordSafe may reach the native keychain, so every function here must run off the EDT.
 */
object KbServerCredentials {
    private const val CREDENTIAL_SERVICE = "Acadus"

    fun resolvePat(serverUrl: String): String? {
        val key = credentialKey(serverUrl) ?: return null
        return PasswordSafe.instance.getPassword(CredentialAttributes(generateServiceName(CREDENTIAL_SERVICE, key)))?.takeIf { it.isNotBlank() }
    }

    fun storePat(serverUrl: String, pat: String?) {
        val key = credentialKey(serverUrl) ?: return
        val attrs = CredentialAttributes(generateServiceName(CREDENTIAL_SERVICE, key))
        if (pat.isNullOrBlank()) PasswordSafe.instance.set(attrs, null) else PasswordSafe.instance.setPassword(attrs, pat.trim())
    }

    /** The PasswordSafe key for [serverUrl], the same for `https://kb.example.org` and `https://kb.example.org/`. */
    fun credentialKey(serverUrl: String): String? = KbServers.normalize(serverUrl)?.let { "acadus.kb.pat:$it" }
}

/** A server the user signed in to: its address, who the token signs in as, and whether the server refused the token. */
class KbServerEntry {
    var url: String = ""
    var email: String = ""

    /** Set when the server answered 401 to the stored token. The token stays in PasswordSafe until it is replaced or removed. */
    var rejected: Boolean = false
    var checkedAt: String = ""
}

/** The servers listed in [AcadusSettings]; no secrets, so it is safe to read anywhere. */
object KbServerSettings {

    private fun entries(): MutableList<KbServerEntry> = AcadusSettings.getInstance().state.knowledgeBaseServers

    fun all(): List<KbServerEntry> = entries().toList()

    fun entry(serverUrl: String): KbServerEntry? {
        val url = KbServers.normalize(serverUrl) ?: return null
        return entries().firstOrNull { KbServers.normalize(it.url) == url }
    }

    /** Records a successful sign-in: remembers the server and clears an earlier rejection. */
    fun signedIn(serverUrl: String, email: String) {
        val url = KbServers.normalize(serverUrl) ?: return
        val entry = entry(url) ?: KbServerEntry().also { entries().add(it) }
        entry.url = url
        entry.email = email
        entry.rejected = false
        entry.checkedAt = java.time.Instant.now().toString()
    }

    /** Remembers [serverUrl] without an account name, for a token the user entered but has not checked. [newToken] clears an earlier rejection. */
    fun remember(serverUrl: String, newToken: Boolean) {
        val url = KbServers.normalize(serverUrl) ?: return
        val entry = entry(url) ?: KbServerEntry().also { entry -> entry.url = url; entries().add(entry) }
        if (newToken) { entry.rejected = false; entry.email = "" }
    }

    /** Flags a 401 on the stored token and keeps the entry (and the token) so the user can replace it. */
    fun markRejected(serverUrl: String) {
        val url = KbServers.normalize(serverUrl) ?: return
        val entry = entry(url) ?: KbServerEntry().also { entry -> entry.url = url; entries().add(entry) }
        entry.rejected = true
        entry.checkedAt = java.time.Instant.now().toString()
    }

    fun isRejected(serverUrl: String): Boolean = entry(serverUrl)?.rejected == true

    fun forget(serverUrl: String) {
        val url = KbServers.normalize(serverUrl) ?: return
        entries().removeAll { KbServers.normalize(it.url) == url }
    }
}
