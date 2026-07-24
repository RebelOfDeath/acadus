package com.jetbrains.acadus.adapters

/**
 * Overleaf's git URL is project-specific, but users paste it in several shapes: the full
 * https://git.overleaf.com/<project_id> URL, the bare project id, or the
 * https://git@git.overleaf.com/<project_id> form some Overleaf UI screens show. All three
 * normalize to the first form, which is what [com.jetbrains.acadus.settings.OverleafCredentials]
 * keys tokens by and what the git remote actually needs.
 */
object OverleafUrlNormalizer {
    private const val HOST = "git.overleaf.com"

    fun normalize(input: String): String {
        val trimmed = input.trim().removeSuffix("/").removeSuffix(".git")
        if (trimmed.isBlank()) return trimmed

        if (!trimmed.contains("/") && !trimmed.contains(":")) {
            return "https://$HOST/$trimmed"
        }

        val withoutScheme = trimmed.substringAfter("://", trimmed)
        val withoutUserInfo = withoutScheme.substringAfter('@', withoutScheme)
        return "https://$withoutUserInfo"
    }
}
