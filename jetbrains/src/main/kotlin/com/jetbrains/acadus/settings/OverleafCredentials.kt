package com.jetbrains.acadus.settings

import com.intellij.credentialStore.CredentialAttributes
import com.intellij.credentialStore.generateServiceName
import com.intellij.ide.passwordSafe.PasswordSafe

/**
 * Overleaf git tokens are stored in PasswordSafe keyed by remote URL (not globally, unlike the
 * AI API key in [AcadusConfig]) since one IDE user may have several projects linked to different
 * Overleaf projects. Never written to any project file — see [AcadusConfig] for why that matters.
 */
object OverleafCredentials {
    private const val CREDENTIAL_SERVICE = "Acadus"
    private const val DEFAULT_TOKEN_KEY = "acadus.overleaf.token:default"

    fun resolveToken(remoteUrl: String): String? {
        val attrs = CredentialAttributes(generateServiceName(CREDENTIAL_SERVICE, credentialKey(remoteUrl)))
        return PasswordSafe.instance.getPassword(attrs)?.takeIf { it.isNotBlank() }
    }

    fun storeToken(remoteUrl: String, token: String?) {
        val attrs = CredentialAttributes(generateServiceName(CREDENTIAL_SERVICE, credentialKey(remoteUrl)))
        if (token.isNullOrBlank()) PasswordSafe.instance.set(attrs, null)
        else PasswordSafe.instance.setPassword(attrs, token)
    }

    /**
     * Overleaf's git token is account-scoped, not project-scoped, so the setup wizard collects
     * it once as a global default before any project (and its git URL) is known. Per-project
     * connect flows fall back to this when they don't have a token of their own yet.
     */
    fun resolveDefaultToken(): String? {
        val attrs = CredentialAttributes(generateServiceName(CREDENTIAL_SERVICE, DEFAULT_TOKEN_KEY))
        return PasswordSafe.instance.getPassword(attrs)?.takeIf { it.isNotBlank() }
    }

    fun storeDefaultToken(token: String?) {
        val attrs = CredentialAttributes(generateServiceName(CREDENTIAL_SERVICE, DEFAULT_TOKEN_KEY))
        if (token.isNullOrBlank()) PasswordSafe.instance.set(attrs, null)
        else PasswordSafe.instance.setPassword(attrs, token)
    }

    private fun credentialKey(remoteUrl: String) = "acadus.overleaf.token:$remoteUrl"
}
