package com.jetbrains.acadus.adapters.exp

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.jetbrains.acadus.adapters.ExecutionService
import com.jetbrains.acadus.model.ExecutionResult
import com.jetbrains.acadus.model.Producer
import com.jetbrains.acadus.settings.AcadusRunnerDefaults
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.AcadusWorkspaceSettings
import com.jetbrains.acadus.settings.RunnerKind
import com.jetbrains.acadus.ui.AcadusNotifications
import java.io.File

/** The runner setting, the executable lookup, and the missing-tool flow: nothing switches runner on its own. */
class RunnerSettingsTest : FakeExpTestCase() {

    private val producer = Producer(id = "train", script = "scripts/train.py", artifacts = emptyList())

    fun testTheDefaultRunnerIsAcadusExp() {
        assertEquals(RunnerKind.ACADUS_EXP, AcadusRunnerDefaults.State().runner)
        assertEquals("", AcadusRunnerSettings.State().runner)
        AcadusRunnerSettings.getInstance(project).state.runner = ""
        AcadusRunnerDefaults.getInstance().state.runner = RunnerKind.ACADUS_EXP
        assertEquals(RunnerKind.ACADUS_EXP, AcadusRunnerSettings.getInstance(project).runner())
    }

    fun testAProjectInheritsTheDefaultUntilItChoosesItsOwn() {
        val settings = AcadusRunnerSettings.getInstance(project)
        settings.state.runner = ""
        AcadusRunnerDefaults.getInstance().state.runner = RunnerKind.BUILT_IN
        assertEquals(RunnerKind.BUILT_IN, settings.runner())

        settings.state.runner = RunnerKind.ACADUS_EXP
        assertEquals(RunnerKind.ACADUS_EXP, settings.runner())
    }

    fun testAnUnknownRunnerNameFallsBackToTheDefaultRunner() {
        assertEquals(RunnerKind.ACADUS_EXP, RunnerKind.normalize("slurm"))
        assertEquals(RunnerKind.ACADUS_EXP, RunnerKind.normalize(null))
        assertEquals(RunnerKind.BUILT_IN, RunnerKind.normalize(" built-in "))
        AcadusRunnerSettings.getInstance(project).state.runner = "garbage"
        assertEquals(RunnerKind.ACADUS_EXP, AcadusRunnerSettings.getInstance(project).runner())
    }

    fun testSettingsSurviveASaveAndLoad() {
        val settings = AcadusRunnerSettings.getInstance(project)
        settings.state.runner = RunnerKind.BUILT_IN
        settings.state.acadusExpExecutablePath = "/opt/acadus-exp"
        val saved = com.intellij.util.xmlb.XmlSerializer.serialize(settings.state)

        val loaded = AcadusRunnerSettings.State()
        com.intellij.util.xmlb.XmlSerializer.deserializeInto(loaded, saved)

        assertEquals(RunnerKind.BUILT_IN, loaded.runner)
        assertEquals("/opt/acadus-exp", loaded.acadusExpExecutablePath)
        val defaults = AcadusRunnerDefaults.getInstance().state
        defaults.runner = RunnerKind.BUILT_IN
        val loadedDefaults = AcadusRunnerDefaults.State()
        com.intellij.util.xmlb.XmlSerializer.deserializeInto(loadedDefaults, com.intellij.util.xmlb.XmlSerializer.serialize(defaults))
        assertEquals(RunnerKind.BUILT_IN, loadedDefaults.runner)
    }

    fun testTheLastTargetPerProducerIsRememberedInTheWorkspaceFile() {
        val workspace = AcadusWorkspaceSettings.getInstance(project)
        workspace.rememberTarget("train", "cluster")
        workspace.rememberTarget("eval", "laptop")
        assertEquals("cluster", workspace.lastTarget("train"))

        val loaded = AcadusWorkspaceSettings.State()
        com.intellij.util.xmlb.XmlSerializer.deserializeInto(loaded, com.intellij.util.xmlb.XmlSerializer.serialize(workspace.state))
        assertEquals(mapOf("train" to "cluster", "eval" to "laptop"), loaded.lastTargets)

        workspace.rememberTarget("train", null)
        assertNull(workspace.lastTarget("train"))
        // The state is in the workspace file, not the shared project settings.
        val storage = AcadusWorkspaceSettings::class.java.getAnnotation(com.intellij.openapi.components.State::class.java).storages.single()
        assertEquals(com.intellij.openapi.components.StoragePathMacros.WORKSPACE_FILE, storage.value)
    }

    fun testAConfiguredExecutableIsFoundAndNeverReplacedByAnother() {
        assertEquals(AcadusExpCli.Found(fake.executable.path, "configured"), AcadusExpCli.resolve(project))

        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = File(fake.dir, "no-such-acadus-exp").path
        assertNull("a configured path that does not run is not swapped for one found elsewhere", AcadusExpCli.resolve(project))
    }

    fun testDetectListsEverythingItFindsWithItsSource() {
        val venvBin = File(baseDir, ".venv/bin").also { it.mkdirs() }
        try {
            File(venvBin, "acadus-exp").apply { writeText("#!/bin/sh\n"); setExecutable(true) }

            val found = AcadusExpCli.detect(baseDir, fake.executable.path)

            assertEquals(AcadusExpCli.Found(fake.executable.path, "configured"), found.first())
            assertTrue(found.toString(), found.any { it.source == "project venv" && it.path == File(venvBin, "acadus-exp").path })
            // A name that is on no path and a folder without a venv give nothing.
            assertTrue(AcadusExpCli.detect(File(fake.dir, "empty"), "definitely-not-installed-acadus-exp").none { it.source == "configured" })
        } finally {
            File(baseDir, ".venv").deleteRecursively()
        }
    }

    fun testWithNoExecutableNothingRunsAndNothingSwitches() {
        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = File(fake.dir, "gone").path

        val result = project.service<ExecutionService>().runScript(producer, EmptyProgressIndicator())

        assertFalse(result.succeeded)
        assertEquals(ExecutionResult.ACADUS_EXP_MISSING, result.failureCode)
        assertTrue(result.stderr, result.stderr.contains("acadus-exp"))
        assertTrue(result.stderr.contains(AcadusExpCli.INSTALL_COMMAND))
        // No record, no process, and above all no change of setting.
        assertEquals(0, runsDir.listFiles()?.size ?: 0)
        assertEquals(0, fake.calls().size)
        assertEquals(RunnerKind.ACADUS_EXP, AcadusRunnerSettings.getInstance(project).runner())
        assertEquals(RunnerKind.ACADUS_EXP, project.service<ExecutionService>().runnerKind())
    }

    fun testOnlyTheExplicitActionSwitchesToTheBuiltInRunner() {
        AcadusRunnerSettings.getInstance(project).state.runner = ""
        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = File(fake.dir, "gone").path
        // A failed run, the missing-tool notification, and the settings dialog's data all leave it alone.
        project.service<ExecutionService>().runScript(producer, EmptyProgressIndicator())
        AcadusNotifications.notifyAcadusExpMissing(project)
        assertEquals(RunnerKind.ACADUS_EXP, AcadusRunnerSettings.getInstance(project).runner())

        AcadusNotifications.useBuiltInRunner(project)

        assertEquals(RunnerKind.BUILT_IN, AcadusRunnerSettings.getInstance(project).runner())
    }

    fun testInstallRunsUvToolInstallWithTheRepositoryUrl() {
        val uv = File(fake.dir, "uv")
        uv.writeText("#!/bin/sh\necho \"uv $@\"\necho \"Installed 1 executable: acadus-exp\"\n")
        uv.setExecutable(true)
        val lines = mutableListOf<String>()

        val outcome = AcadusExpInstaller.runInstall(uv.path, null) { lines += it }

        assertTrue(outcome.output, outcome.ok)
        assertTrue(outcome.output.contains("uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git"))
        assertTrue(lines.toString(), lines.any { it.contains("Installed 1 executable") })
        // Installing never touches the runner setting.
        assertEquals(RunnerKind.ACADUS_EXP, AcadusRunnerSettings.getInstance(project).runner())
    }

    fun testAFailedInstallReportsItsOutput() {
        val uv = File(fake.dir, "uv")
        uv.writeText("#!/bin/sh\necho 'error: no network' >&2\nexit 2\n")
        uv.setExecutable(true)

        val outcome = AcadusExpInstaller.runInstall(uv.path, null)

        assertFalse(outcome.ok)
        assertEquals(2, outcome.exitCode)
        assertTrue(outcome.output.contains("no network"))
        val missing = AcadusExpInstaller.runInstall(File(fake.dir, "no-uv").path, null)
        assertFalse(missing.ok)
    }

    fun testInstallCommandIsTheDocumentedOne() {
        assertEquals("uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git", AcadusExpCli.INSTALL_COMMAND)
    }
}
