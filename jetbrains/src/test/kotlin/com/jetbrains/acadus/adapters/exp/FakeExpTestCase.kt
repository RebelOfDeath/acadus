package com.jetbrains.acadus.adapters.exp

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.settings.AcadusRunnerDefaults
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.AcadusWorkspaceSettings
import com.jetbrains.acadus.settings.RunnerKind
import java.io.File

/**
 * A project whose runner is acadus-exp, pointed at a [FakeAcadusExp], with fast polling. Every
 * setting it changes goes back in [tearDown], since the light project outlives a test.
 */
abstract class FakeExpTestCase : BasePlatformTestCase() {

    protected lateinit var fake: FakeAcadusExp
    protected val baseDir get() = File(project.basePath!!)
    protected val runsDir get() = File(baseDir, ".acadus/runs")
    private lateinit var savedProject: AcadusRunnerSettings.State
    private lateinit var savedDefaults: AcadusRunnerDefaults.State
    private var savedPolicy = RunWatcher.defaultPolicy

    override fun setUp() {
        super.setUp()
        fake = FakeAcadusExp()
        savedProject = AcadusRunnerSettings.getInstance(project).state.copy()
        savedDefaults = AcadusRunnerDefaults.getInstance().state.copy()
        savedPolicy = RunWatcher.defaultPolicy
        RunWatcher.defaultPolicy = PollPolicy(initialMs = 10, maxMs = 20, maxConsecutiveFailures = 3, cancelGraceMs = 2_000)
        AcadusRunnerSettings.getInstance(project).state.apply {
            runner = RunnerKind.ACADUS_EXP
            acadusExpExecutablePath = fake.executable.path
        }
        // The light fixture's project folder is not created on disk until something writes to it.
        baseDir.mkdirs()
        File(baseDir, ".acadus").deleteRecursively()
    }

    /** Runs [block], which must throw a [T], and returns it (the platform's assertThrows returns nothing). */
    protected inline fun <reified T : Throwable> expectFailure(block: () -> Unit): T {
        try { block() } catch (e: Throwable) {
            if (e is T) return e
            throw e
        }
        fail("expected ${T::class.java.simpleName}")
        throw IllegalStateException()
    }

    override fun tearDown() {
        try {
            RunWatcher.defaultPolicy = savedPolicy
            AcadusRunnerSettings.getInstance(project).loadState(savedProject)
            AcadusRunnerDefaults.getInstance().loadState(savedDefaults)
            AcadusWorkspaceSettings.getInstance(project).state.lastTargets.clear()
            File(baseDir, ".acadus").deleteRecursively()
            fake.cleanUp()
        } finally {
            super.tearDown()
        }
    }
}
