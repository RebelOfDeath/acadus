package io.acadus.settings

import com.intellij.credentialStore.CredentialAttributes
import com.intellij.credentialStore.generateServiceName
import com.intellij.ide.passwordSafe.PasswordSafe
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.typesafe.config.Config
import com.typesafe.config.ConfigFactory
import java.io.File

/**
 * Layered HOCON configuration (R2).
 *
 * Precedence (highest wins):
 *   .acadus/acadus.conf (project-level, committed — non-secret settings only)
 *   ~/.acadus/acadus.conf (user-level, machine-wide)
 *   reference.conf (shipped defaults)
 *
 * API key is NEVER read from the project-level file (it lives in git).
 * Key resolution: ACADUS_API_KEY env → OPENAI_API_KEY env → PasswordSafe.
 */
@Service(Service.Level.PROJECT)
class AcadusConfig(private val project: Project) {

    companion object {
        private const val CREDENTIAL_SERVICE = "Acadus"
        private const val CREDENTIAL_KEY = "acadus.ai.apiKey"

        fun getInstance(project: Project): AcadusConfig = project.service()

        fun resolveApiKeyGlobal(): String? {
            System.getenv("ACADUS_API_KEY")?.takeIf { it.isNotBlank() }?.let { return it }
            System.getenv("OPENAI_API_KEY")?.takeIf { it.isNotBlank() }?.let { return it }

            // User-level HOCON only (never project-level; that's blocked in buildConfig).
            val userFile = userConfFile()
            if (userFile?.exists() == true) {
                val userConf = runCatching { ConfigFactory.parseFile(userFile) }.getOrNull()
                val keyFromFile = runCatching { userConf?.getString("acadus.ai.http.api-key") }.getOrNull()
                if (!keyFromFile.isNullOrBlank()) return keyFromFile
            }

            val attrs = CredentialAttributes(generateServiceName(CREDENTIAL_SERVICE, CREDENTIAL_KEY))
            return PasswordSafe.instance.getPassword(attrs)?.takeIf { it.isNotBlank() }
        }

        internal fun userConfFile(): File =
            File(System.getProperty("user.home"), ".acadus/acadus.conf")
    }

    @Volatile
    private var cachedConfig: Config? = null
    @Volatile
    private var cachedOverrideConfig: Config? = null
    @Volatile
    private var projectFileMtime: Long = -1
    @Volatile
    private var userFileMtime: Long = -1

    private val effectiveConfig: Config
        get() {
            ensureConfigCached()
            return cachedConfig!!
        }

    // Project+user layers only, without the shipped reference.conf fallback -- lets callers tell
    // "the user explicitly configured this in a .acadus/acadus.conf file" apart from "this is just
    // the bundled default", which effectiveConfig can't distinguish since it always resolves to
    // something.
    private val overrideOnlyConfig: Config
        get() {
            ensureConfigCached()
            return cachedOverrideConfig!!
        }

    private fun ensureConfigCached() {
        val projectFile = projectConfFile()
        val userFile = userConfFile()
        val pMtime = projectFile?.lastModified() ?: 0L
        val uMtime = userFile?.lastModified() ?: 0L

        if (cachedConfig == null || pMtime != projectFileMtime || uMtime != userFileMtime) {
            val (full, overrideOnly) = buildConfig(projectFile, userFile)
            cachedConfig = full
            cachedOverrideConfig = overrideOnly
            projectFileMtime = pMtime
            userFileMtime = uMtime
        }
    }

    private fun buildConfig(projectFile: File?, userFile: File?): Pair<Config, Config> {
        val reference = ConfigFactory.defaultReference(AcadusConfig::class.java.classLoader)

        val userConf = if (userFile?.exists() == true) {
            runCatching { ConfigFactory.parseFile(userFile) }.getOrElse { ConfigFactory.empty() }
        } else ConfigFactory.empty()

        val projectConf = if (projectFile?.exists() == true) {
            val parsed = runCatching { ConfigFactory.parseFile(projectFile) }.getOrElse { ConfigFactory.empty() }
            // Hard rule: block api-key in the project-level file so it never ends up in git.
            if (parsed.hasPath("acadus.ai.http.api-key")) {
                warnApiKeyInProjectFile()
                parsed.withoutPath("acadus.ai.http.api-key")
            } else parsed
        } else ConfigFactory.empty()

        val overrideOnly = projectConf.withFallback(userConf)
        val full = overrideOnly.withFallback(reference).resolve()
        return full to overrideOnly
    }

    // --- Typed accessors ---

    fun aiProvider(): String = effectiveConfig.getString("acadus.ai.provider")

    /** Null unless a .acadus/acadus.conf or ~/.acadus/acadus.conf file explicitly sets this. */
    fun aiProviderOverride(): String? =
        if (overrideOnlyConfig.hasPath("acadus.ai.provider")) overrideOnlyConfig.getString("acadus.ai.provider") else null
    fun aiTemperature(): Double = effectiveConfig.getDouble("acadus.ai.http.temperature")
    fun aiMaxTokens(): Int = effectiveConfig.getInt("acadus.ai.http.max-tokens")
    fun aiRequestTimeoutSeconds(): Int = effectiveConfig.getInt("acadus.ai.http.request-timeout-seconds")

    fun aiClaudeCliTimeoutSeconds(): Int = effectiveConfig.getInt("acadus.ai.claude-cli.request-timeout-seconds")

    /**
     * The engine or model a `.acadus/acadus.conf` file explicitly sets for [role] under
     * `acadus.agents.roles.<role>`. [field] is `engine` or `model`. Null when no file sets it.
     */
    fun agentRoleOverride(role: String, field: String): String? =
        explicitString("acadus.agents.roles.$role.$field")

    /** The default engine a `.acadus/acadus.conf` file explicitly sets with `acadus.agents.default-engine`, or null. */
    fun agentDefaultEngineOverride(): String? = explicitString("acadus.agents.default-engine")

    private fun explicitString(path: String): String? =
        runCatching { overrideOnlyConfig.getString(path) }.getOrNull()?.trim()?.ifBlank { null }

    fun resolveHttpBaseUrl(settingsValue: String): String = layered("acadus.ai.http.base-url", settingsValue)
    fun resolveHttpModel(settingsValue: String): String = layered("acadus.ai.http.model", settingsValue)
    fun resolveClaudeCliPath(settingsValue: String): String = layered("acadus.ai.claude-cli.executable-path", settingsValue)
    fun resolveClaudeCliModel(settingsValue: String): String = layered("acadus.ai.claude-cli.model", settingsValue)

    /**
     * A value explicitly set in a .acadus/acadus.conf or ~/.acadus/acadus.conf file wins, then the
     * IDE Settings value, then the bundled reference.conf default. Reading [effectiveConfig] first
     * and falling back to Settings on blank never reaches Settings, since reference.conf always
     * supplies a value.
     */
    private fun layered(path: String, settingsValue: String): String {
        val explicit = runCatching { overrideOnlyConfig.getString(path) }.getOrNull()
        if (!explicit.isNullOrBlank()) return explicit
        return settingsValue.ifBlank { runCatching { effectiveConfig.getString(path) }.getOrDefault("") }
    }

    /**
     * `acadus.languages.mPreference`: the run kind Register Producer writes for a `.m` script, `matlab`
     * (the default) or `octave`. Any other value reads as `matlab`.
     */
    fun mPreference(): String {
        val value = runCatching { effectiveConfig.getString("acadus.languages.mPreference") }.getOrDefault("matlab").trim().lowercase()
        return if (value == "octave") "octave" else "matlab"
    }

    /** Project-relative folder of the acadus-kb knowledge base; see reference.conf. */
    fun knowledgeBasePath(): String =
        runCatching { effectiveConfig.getString("acadus.knowledge-base.path") }.getOrDefault("").trim().ifBlank { "literature" }

    /** R3: "sentence" (default) or "paragraph" — controls how much surrounding text the model sees. */
    fun aiContext(): String = runCatching { effectiveConfig.getString("acadus.ai.context") }.getOrDefault("sentence")

    /**
     * Returns the resolved API key, or null if none is configured.
     * Resolution order: ACADUS_API_KEY env → OPENAI_API_KEY env → PasswordSafe.
     * Never reads from the project-level HOCON file.
     */
    fun resolveApiKey(): String? = resolveApiKeyGlobal()

    /** Stores the API key in PasswordSafe (called from the settings UI). */
    fun storeApiKey(key: String?) {
        val attrs = CredentialAttributes(generateServiceName(CREDENTIAL_SERVICE, CREDENTIAL_KEY))
        if (key.isNullOrBlank()) {
            PasswordSafe.instance.set(attrs, null)
        } else {
            PasswordSafe.instance.setPassword(attrs, key)
        }
    }

    /** Invalidate the config cache (called when .acadus/acadus.conf changes). */
    fun invalidate() {
        cachedConfig = null
    }

    /** The committed .acadus/acadus.conf, whether or not it exists yet. */
    fun projectConfFile(): File? {
        val base = project.guessProjectDir()?.path ?: return null
        return File(base, ".acadus/acadus.conf")
    }

    private fun warnApiKeyInProjectFile() {
        val group = runCatching {
            NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
        }.getOrNull() ?: return
        group.createNotification(
            "Acadus: api-key found in .acadus/acadus.conf",
            "Move the api-key to ~/.acadus/acadus.conf or use the ACADUS_API_KEY environment variable. The project file is committed to git.",
            NotificationType.WARNING
        ).notify(project)
    }
}
