package com.jetbrains.acadus.adapters.exp

import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.AcadusWorkspaceSettings
import com.jetbrains.acadus.settings.RunnerKind
import com.jetbrains.acadus.ui.TargetPicker
import com.jetbrains.acadus.ui.TargetPickerDialog
import java.io.File

/** The data behind the target picker and Check target: `targets list`, `targets check`, and the preselection rules. */
class TargetCatalogTest : FakeExpTestCase() {

    fun testTargetsAreListedWithTheirKindsDefaultAndProblems() {
        fake.targets(FakeAcadusExp.THREE_TARGETS)

        val list = TargetCatalog.list(project)

        assertNull(list.error)
        assertEquals("laptop", list.default)
        assertEquals(listOf("laptop", "box", "bad"), list.targets.map { it.name })
        val laptop = list.targets[0]
        assertTrue(laptop.isDefault)
        assertTrue(laptop.isLocal)
        assertEquals("local, direct, venv", laptop.summary)
        val box = list.targets[1]
        assertFalse(box.isLocal)
        assertEquals("gpu-box, direct, docker", box.summary)
        val bad = list.targets[2]
        assertFalse(bad.valid)
        assertEquals(listOf("unknown host 'weird'"), bad.problems)
        assertEquals("laptop", list.preselected?.name)
    }

    fun testWithNoConfigurationTheImplicitLocalTargetIsOffered() {
        val list = TargetCatalog.list(project)

        assertEquals(listOf("local"), list.targets.map { it.name })
        assertTrue(list.targets.single().implicit)
        assertTrue(list.targets.single().isLocal)
        assertNull(list.default)
        // One target: nothing to choose, so the picker does not open.
        assertFalse(TargetPicker.shouldAsk(RunnerKind.ACADUS_EXP, list))
    }

    fun testWhenAcadusExpIsMissingTheListSaysSo() {
        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = File(fake.dir, "gone").path

        val list = TargetCatalog.list(project)

        assertEquals("acadus-exp is not installed", list.error)
        assertTrue(list.targets.isEmpty())
        assertFalse(TargetPicker.shouldAsk(RunnerKind.ACADUS_EXP, list))
    }

    fun testBrokenOutputOfTargetsListIsAnErrorNotACrash() {
        fake.mode("malformed")
        assertNotNull(TargetCatalog.list(project).error)
        fake.mode("exit1-with-line")
        assertEquals("the project has no manifest", TargetCatalog.list(project).error)
    }

    fun testThePickerIsHiddenForTheBuiltInRunnerAndForASingleTarget() {
        fake.targets(FakeAcadusExp.THREE_TARGETS)
        val list = TargetCatalog.list(project)

        assertTrue(TargetPicker.shouldAsk(RunnerKind.ACADUS_EXP, list))
        assertFalse("the built-in runs locally only", TargetPicker.shouldAsk(RunnerKind.BUILT_IN, list))
        // The invalid target does not count: one valid target is nothing to choose between.
        val one = list.copy(targets = list.targets.filter { it.name == "laptop" || !it.valid })
        assertFalse(TargetPicker.shouldAsk(RunnerKind.ACADUS_EXP, one))
    }

    fun testPreselectionPrefersTheLastChoiceThenTheManifestThenTheDefault() {
        fake.targets(FakeAcadusExp.THREE_TARGETS)
        val list = TargetCatalog.list(project)

        assertEquals("laptop", TargetPicker.preselect(list, null, null)?.name)
        assertEquals("box", TargetPicker.preselect(list, null, "box")?.name)
        assertEquals("laptop", TargetPicker.preselect(list, "laptop", "box")?.name)
        assertEquals("box", TargetPicker.preselect(list, "box", "laptop")?.name)
        // A remembered target that was deleted or is invalid falls through to the next rule.
        assertEquals("box", TargetPicker.preselect(list, "gone", "box")?.name)
        assertEquals("laptop", TargetPicker.preselect(list, "bad", null)?.name)
    }

    fun testTheChoiceIsRememberedPerProducer() {
        val workspace = AcadusWorkspaceSettings.getInstance(project)
        workspace.rememberTarget("train", "box")
        workspace.rememberTarget("eval", "laptop")

        assertEquals("box", workspace.lastTarget("train"))
        assertEquals("laptop", workspace.lastTarget("eval"))
        assertNull(workspace.lastTarget("prep"))
    }

    fun testCheckTargetReturnsEachCheckWithItsStatus() {
        fake.checks("""{"box": {"checks": [
            {"check": "connection", "status": "failed", "message": "gpu-box: Connection refused"},
            {"check": "rsync", "status": "warning", "message": "rsync missing on the host; scp copies instead"},
            {"check": "workdir", "status": "ok", "message": "writable"}], "failed": 1, "warnings": 1}}""")

        val result = TargetCatalog.check(project, "box")

        assertNull(result.error)
        assertFalse(result.ok)
        assertEquals(1, result.failed)
        assertEquals(1, result.warnings)
        assertEquals(listOf("connection" to "failed", "rsync" to "warning", "workdir" to "ok"), result.checks.map { it.check to it.status })
        assertEquals(
            "[failed] connection: gpu-box: Connection refused\n[warning] rsync: rsync missing on the host; scp copies instead\n[ok] workdir: writable",
            TargetPickerDialog.formatCheck(result)
        )
    }

    fun testCheckTargetThatPassesIsOk() {
        val result = TargetCatalog.check(project, "local")
        assertTrue(result.ok)
        assertEquals("local", result.target)
        assertEquals(listOf("host"), result.checks.map { it.check })
    }

    fun testCheckOfAnUnknownTargetIsAnErrorWithTheReason() {
        val result = TargetCatalog.check(project, "nope")

        assertFalse(result.ok)
        assertTrue(result.error!!, result.error!!.contains("no target named 'nope'"))
        assertEquals(result.error, TargetPickerDialog.formatCheck(result))
    }

    fun testCheckWithAMissingToolSaysSo() {
        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = File(fake.dir, "gone").path
        assertEquals("acadus-exp is not installed", TargetCatalog.check(project, "box").error)
    }

    fun testCheckWithoutANameChecksTheDefault() {
        TargetCatalog.check(project, null)
        val args = fake.callsTo("targets").last()
        assertEquals(listOf("targets", "check"), args.subList(args.indexOf("targets"), args.size))
    }

    fun testTheImplicitLocalTargetIsCheckedAsTheDefaultSinceAcadusExpDoesNotKnowItByName() {
        // No target is configured: `local` is implicit, and `targets check local` would fail with unknown-target.
        TargetCatalog.check(project, "local")
        val args = fake.callsTo("targets").last()
        assertEquals(listOf("targets", "check"), args.subList(args.indexOf("targets"), args.size))

        // A configured target that is called local is checked by name.
        fake.targets(FakeAcadusExp.THREE_TARGETS.replace("\"laptop\"", "\"local\""))
        TargetCatalog.check(project, "local")
        assertEquals("local", fake.callsTo("targets").last().last())
    }
}
