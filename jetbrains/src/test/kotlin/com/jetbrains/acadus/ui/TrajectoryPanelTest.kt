package com.jetbrains.acadus.ui

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.trajectory.EventKind
import com.jetbrains.acadus.trajectory.NavTarget
import com.jetbrains.acadus.trajectory.ProjectSideReader
import com.jetbrains.acadus.trajectory.TrajectoryFixtures
import com.jetbrains.acadus.trajectory.TrajectoryJoin
import java.io.File
import java.nio.file.Files

/** The timeline panel: rows, kind filters, and what a double-click opens. */
class TrajectoryPanelTest : BasePlatformTestCase() {

    private lateinit var dir: File

    override fun setUp() {
        super.setUp()
        dir = Files.createTempDirectory("acadus-trajectory-ui").toFile()
        TrajectoryFixtures.writeProject(dir)
    }

    override fun tearDown() {
        try { dir.deleteRecursively() } finally { super.tearDown() }
    }

    private val opened = mutableListOf<NavTarget>()

    private fun panel(): TrajectoryPanel {
        val t = TrajectoryJoin.join(TrajectoryFixtures.IDEA, TrajectoryFixtures.extendedKb(), null, ProjectSideReader.read(dir, TrajectoryFixtures.IDEA))
        return TrajectoryPanel(project, t, onReload = {}, open = { _, target -> opened += target })
    }

    fun testShowsEveryEventAndFiltersByKind() {
        val p = panel()
        assertEquals(p.trajectory.events.size, p.rowCount())

        p.setKindShown(EventKind.RUN, false)

        assertEquals(p.trajectory.events.size - 9, p.rowCount())
        assertFalse(EventKind.RUN in p.rowKinds())
        p.setKindShown(EventKind.RUN, true)
        assertEquals(p.trajectory.events.size, p.rowCount())
    }

    fun testOpeningARowOpensItsFirstTarget() {
        val p = panel()
        p.setKindShown(EventKind.RESULT, true)
        EventKind.entries.filter { it != EventKind.RESULT }.forEach { p.setKindShown(it, false) }

        p.selectRow(0)
        p.openSelected()

        assertEquals(listOf<NavTarget>(NavTarget.KbRoute("x/ideation/result/${TrajectoryFixtures.RESULT}", "Result in the knowledge base")), opened)
    }

    fun testARowWithNoTargetOpensNothing() {
        val p = panel()
        EventKind.entries.filter { it != EventKind.STATUS }.forEach { p.setKindShown(it, false) }

        p.selectRow(0)
        p.openSelected()

        assertTrue(opened.isEmpty())
    }
}
