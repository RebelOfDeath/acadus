package io.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import io.acadus.adapters.OverleafSyncAdapter
import io.acadus.adapters.OverleafUrlNormalizer
import io.acadus.model.OverleafSyncResult
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.OverleafCredentials
import kotlinx.serialization.Serializable

@Serializable
data class OverleafConnection(val remoteUrl: String, val tokenStored: Boolean, val syncRoot: String?)

@Serializable
data class OverleafConflictInfo(
    val path: String,
    val existsLocally: Boolean,
    val existsOnOverleaf: Boolean,
    /** Set only for a binary file: resolve it with keep_local or take_overleaf, there is no text to merge. */
    val binary: Boolean? = null,
    /** Binary files only: where the Overleaf bytes were saved next to the local file. */
    val overleafCopy: String? = null
)

@Serializable
data class OverleafSyncReport(
    val success: Boolean,
    val error: String?,
    val changedFiles: List<String>,
    val conflicts: List<OverleafConflictInfo>,
    val syncRoot: String?,
    val note: String?
)

@Serializable
data class OverleafConflictContent(
    val path: String,
    val localContent: String?,
    val overleafContent: String?,
    /** Set only for a binary file: both contents are then null and only the sizes are known. */
    val binary: Boolean? = null,
    val localSize: Long? = null,
    val overleafSize: Long? = null,
    val overleafCopy: String? = null
)

@Serializable
data class ConflictResolution(
    val path: String,
    /** keep_local, take_overleaf, delete, or custom (with content). */
    val action: String,
    val content: String? = null
)

@Serializable
data class ResolutionReport(val applied: List<String>, val remainingConflicts: List<String>, val note: String)

/**
 * Overleaf git sync. Conflicts the UI reviews in the partial-accept dialog are kept in
 * [AcadusMcpSession] so the agent can inspect and resolve them in later calls.
 */
internal class OverleafOps(private val project: Project) {

    private val adapter get() = project.service<OverleafSyncAdapter>()
    private val session get() = AcadusMcpSession.getInstance(project)

    fun connect(remoteUrl: String, token: String?): OverleafConnection {
        if (remoteUrl.isBlank()) toolError("Pass the Overleaf project's git URL or id (Overleaf menu > Git).")
        val normalized = OverleafUrlNormalizer.normalize(remoteUrl.trim())
        // Same fallbacks the connect dialog prefills: a token pasted inside the URL, then any
        // token already stored for this remote, then the account-level default token.
        val resolvedToken = token?.takeIf { it.isNotBlank() }
            ?: OverleafUrlNormalizer.embeddedToken(remoteUrl.trim())
            ?: OverleafCredentials.resolveToken(normalized)
            ?: OverleafCredentials.resolveDefaultToken()
        AcadusProjectSettings.getInstance(project).state.overleafRemoteUrl = normalized
        OverleafCredentials.storeToken(normalized, resolvedToken)
        adapter.ensureShadowIgnored()
        return OverleafConnection(normalized, !resolvedToken.isNullOrBlank(), adapter.syncRootDir()?.let { project.relativize(it) })
    }

    fun pull(indicator: ProgressIndicator): OverleafSyncReport = sync(adapter.pull(indicator), pushed = false)

    fun push(indicator: ProgressIndicator): OverleafSyncReport = sync(adapter.push(indicator), pushed = true)

    private fun sync(result: OverleafSyncResult, pushed: Boolean): OverleafSyncReport {
        if (result.success) {
            session.setOverleafConflicts(result.conflicts)
            project.rebuildGraph()
        }
        val note = when {
            !result.success -> null
            result.conflicts.isNotEmpty() && pushed ->
                "Nothing was pushed: resolve the conflicts with acadus_overleaf_resolve_conflicts, then push again."
            result.conflicts.isNotEmpty() ->
                "Conflicting files were left untouched locally. Inspect them with acadus_overleaf_show_conflict and resolve with acadus_overleaf_resolve_conflicts."
            pushed -> "Pushed to Overleaf."
            else -> null
        }
        return OverleafSyncReport(
            success = result.success,
            error = result.error,
            changedFiles = result.changedFiles,
            conflicts = result.conflicts.map {
                if (it.binary) {
                    OverleafConflictInfo(it.path, it.localSize != null, it.remoteSize != null, binary = true, overleafCopy = it.remoteCopy)
                } else {
                    OverleafConflictInfo(it.path, it.localContent != null, it.remoteContent != null)
                }
            },
            syncRoot = adapter.syncRootDir()?.let { project.relativize(it) },
            note = note
        )
    }

    fun showConflict(path: String): OverleafConflictContent {
        val conflict = session.overleafConflicts()[path] ?: toolError(unknownConflict(path))
        if (conflict.binary) {
            return OverleafConflictContent(
                path, null, null, binary = true,
                localSize = conflict.localSize, overleafSize = conflict.remoteSize, overleafCopy = conflict.remoteCopy
            )
        }
        return OverleafConflictContent(path, conflict.localContent, conflict.remoteContent)
    }

    fun resolve(resolutions: List<ConflictResolution>): ResolutionReport {
        val conflicts = session.overleafConflicts()
        val results = LinkedHashMap<String, String?>()
        // A binary file is never written from text: it is resolved as a whole by keeping one side.
        val binaryChoices = LinkedHashMap<String, Boolean>()
        for (resolution in resolutions) {
            val conflict = conflicts[resolution.path] ?: toolError(unknownConflict(resolution.path))
            val action = resolution.action.lowercase()
            if (conflict.binary) {
                when (action) {
                    "keep_local" -> binaryChoices[resolution.path] = false
                    "take_overleaf" -> binaryChoices[resolution.path] = true
                    "delete" -> results[resolution.path] = null
                    "custom" -> toolError("'${resolution.path}' is a binary file. Use keep_local or take_overleaf, not custom.")
                    else -> toolError("Unknown action '${resolution.action}'. Use keep_local, take_overleaf, delete or custom.")
                }
                continue
            }
            results[resolution.path] = when (action) {
                "keep_local" -> conflict.localContent
                "take_overleaf" -> conflict.remoteContent
                "delete" -> null
                "custom" -> resolution.content ?: toolError("Resolution 'custom' for '${resolution.path}' needs content.")
                else -> toolError("Unknown action '${resolution.action}'. Use keep_local, take_overleaf, delete or custom.")
            }
        }
        val rejected = adapter.applyConflictResolutions(results) + adapter.resolveBinaryConflicts(binaryChoices)
        if (rejected.isNotEmpty()) toolError("Refused paths outside the sync root: ${rejected.joinToString()}")
        (results.keys + binaryChoices.keys).forEach { session.removeOverleafConflict(it) }
        project.rebuildGraph()
        return ResolutionReport(
            applied = (results.keys + binaryChoices.keys).toList(),
            remainingConflicts = session.overleafConflicts().keys.toList(),
            note = "Resolved files are written locally; acadus_overleaf_push sends them to Overleaf."
        )
    }

    private fun unknownConflict(path: String) =
        "No outstanding Overleaf conflict for '$path'. Conflicts come from the latest acadus_overleaf_pull or acadus_overleaf_push."
}

class AcadusOverleafToolset : McpToolset {

    @McpTool(name = "acadus_overleaf_connect")
    @McpDescription(
        "Links the manuscript to an Overleaf project's git remote and stores its git token in the IDE " +
        "password safe. Accepts a bare project id, the git URL, or a URL with the token embedded. Without " +
        "a token, reuses one already stored for that remote or the account token."
    )
    suspend fun connect(
        @McpDescription("Overleaf project id or git URL.") remoteUrl: String,
        @McpDescription("Overleaf git authentication token.") token: String? = null
    ): OverleafConnection = acadusCall { OverleafOps(it).connect(remoteUrl, token) }

    @McpTool(name = "acadus_overleaf_pull")
    @McpDescription(
        "Pulls the Overleaf project into the manuscript folder. Files changed only on Overleaf are " +
        "copied in; files changed on both sides are reported as conflicts and left untouched."
    )
    suspend fun pull(): OverleafSyncReport =
        acadusTask("Acadus: pulling from Overleaf") { project, indicator -> OverleafOps(project).pull(indicator) }

    @McpTool(name = "acadus_overleaf_push")
    @McpDescription(
        "Pushes the local manuscript to Overleaf after merging Overleaf's changes. If both sides changed " +
        "a file, pushes nothing and reports the conflicts. The IDE asks the user first unless MCP brave " +
        "mode is on, since this publishes to a shared project."
    )
    suspend fun push(): OverleafSyncReport {
        confirmWithUser("Acadus: push to Overleaf", "An AI agent wants to push the local manuscript to the connected Overleaf project.")
        return acadusTask("Acadus: pushing to Overleaf") { project, indicator -> OverleafOps(project).push(indicator) }
    }

    @McpTool(name = "acadus_overleaf_show_conflict")
    @McpDescription("Shows the local and the Overleaf content of one conflicting file (null when that side has no file).")
    suspend fun showConflict(
        @McpDescription("Conflict path, relative to the sync root, as reported by pull or push.") path: String
    ): OverleafConflictContent = acadusCall { OverleafOps(it).showConflict(path) }

    @McpTool(name = "acadus_overleaf_resolve_conflicts")
    @McpDescription(
        "Resolves Overleaf conflicts by writing each file locally: keep_local, take_overleaf, delete, or " +
        "custom with merged content. Then call acadus_overleaf_push to send the result."
    )
    suspend fun resolveConflicts(
        @McpDescription("One resolution per conflicting path.") resolutions: List<ConflictResolution>
    ): ResolutionReport = acadusCall { OverleafOps(it).resolve(resolutions) }
}
