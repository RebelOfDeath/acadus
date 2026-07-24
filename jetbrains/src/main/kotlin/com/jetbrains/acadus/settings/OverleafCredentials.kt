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

    fun resolveToken(remoteUrl: String): String? {
        val attrs = CredentialAttributes(generateServiceName(CREDENTIAL_SERVICE, credentialKey(remoteUrl)))
        return PasswordSafe.instance.getPassword(attrs)?.takeIf { it.isNotBlank() }
    }

    fun storeToken(remoteUrl: String, token: String?) {
        val attrs = CredentialAttributes(generateServiceName(CREDENTIAL_SERVICE, credentialKey(remoteUrl)))
        if (token.isNullOrBlank()) PasswordSafe.instance.set(attrs, null)
        else PasswordSafe.instance.setPassword(attrs, token)
    }

    private fun credentialKey(remoteUrl: String) = "acadus.overleaf.token:$remoteUrl"
}
