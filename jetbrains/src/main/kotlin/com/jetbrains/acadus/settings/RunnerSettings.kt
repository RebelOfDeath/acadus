package com.jetbrains.acadus.settings

import com.intellij.openapi.components.PersistentStateComponent
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.State
import com.intellij.openapi.components.Storage
import com.intellij.openapi.components.StoragePathMacros
import com.intellij.openapi.components.service
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.project.Project

/** The two runners a producer can go through (`docs/settings.md`, "Runner"). */
object RunnerKind {
    const val ACADUS_EXP = "acadus-exp"
    const val BUILT_IN = "built-in"
    val ALL = listOf(ACADUS_EXP, BUILT_IN)

    /** [id] when it names a runner, else the default. */
    fun normalize(id: String?): String = ALL.firstOrNull { it == id?.trim() } ?: ACADUS_EXP
}

/**
 * The runner every project uses unless it chooses its own, and the acadus-exp executable (blank
 * means "look for it", see [com.jetbrains.acadus.adapters.exp.AcadusExpCli.detect]).
 */
@State(name = "AcadusRunnerDefaults", storages = [Storage("acadus-runner.xml")])
@Service(Service.Level.APP)
class AcadusRunnerDefaults : PersistentStateComponent<AcadusRunnerDefaults.State> {

    data class State(
        var runner: String = RunnerKind.ACADUS_EXP,
        var acadusExpExecutablePath: String = ""
    )

    private var myState = State()
    override fun getState(): State = myState
    override fun loadState(state: State) { myState = state }

    companion object {
        fun getInstance(): AcadusRunnerDefaults = ApplicationManager.getApplication().getService(AcadusRunnerDefaults::class.java)
    }
}

/**
 * This project's runner and acadus-exp executable. A blank value inherits the default from
 * [AcadusRunnerDefaults]. Nothing in the plugin changes either value on its own: the missing-tool
 * prompt offers "Use the built-in runner" and the person decides.
 */
@State(name = "AcadusRunnerSettings", storages = [Storage("acadus-runner.xml")])
@Service(Service.Level.PROJECT)
class AcadusRunnerSettings : PersistentStateComponent<AcadusRunnerSettings.State> {

    data class State(
        /** `acadus-exp`, `built-in`, or blank for the default. */
        var runner: String = "",
        var acadusExpExecutablePath: String = ""
    )

    private var myState = State()
    override fun getState(): State = myState
    override fun loadState(state: State) { myState = state }

    /** The runner this project uses: its own choice, else the default. */
    fun runner(): String = state.runner.takeIf { it.isNotBlank() }?.let { RunnerKind.normalize(it) }
        ?: RunnerKind.normalize(AcadusRunnerDefaults.getInstance().state.runner)

    /** The configured acadus-exp executable (a path or a bare name), or blank. */
    fun executablePath(): String = state.acadusExpExecutablePath.trim().ifBlank { AcadusRunnerDefaults.getInstance().state.acadusExpExecutablePath.trim() }

    companion object {
        fun getInstance(project: Project): AcadusRunnerSettings = project.service()
    }
}

/**
 * Per-user, per-project choices that stay out of git and out of the shared `.idea` files: the
 * target last used for each producer.
 */
@State(name = "AcadusWorkspaceSettings", storages = [Storage(StoragePathMacros.WORKSPACE_FILE)])
@Service(Service.Level.PROJECT)
class AcadusWorkspaceSettings : PersistentStateComponent<AcadusWorkspaceSettings.State> {

    class State {
        /** Producer id to the name of the target chosen for it last. */
        var lastTargets: MutableMap<String, String> = mutableMapOf()
    }

    private var myState = State()
    override fun getState(): State = myState
    override fun loadState(state: State) { myState = state }

    fun lastTarget(producerId: String): String? = myState.lastTargets[producerId]?.takeIf { it.isNotBlank() }

    fun rememberTarget(producerId: String, target: String?) {
        if (target.isNullOrBlank()) myState.lastTargets.remove(producerId) else myState.lastTargets[producerId] = target
    }

    companion object {
        fun getInstance(project: Project): AcadusWorkspaceSettings = project.service()
    }
}
