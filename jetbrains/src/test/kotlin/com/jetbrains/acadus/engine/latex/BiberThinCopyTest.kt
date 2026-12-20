package com.jetbrains.acadus.engine.latex

import com.intellij.openapi.util.io.FileUtil
import junit.framework.TestCase
import java.io.File

class BiberThinCopyTest : TestCase() {

    private lateinit var scratch: File
    private lateinit var universalBiber: File
    private val commands = mutableListOf<List<String>>()

    override fun setUp() {
        super.setUp()
        scratch = FileUtil.createTempDirectory("biber-thin", null)
        universalBiber = File(scratch, "texbin/biber").apply {
            parentFile.mkdirs()
            writeBytes(byteArrayOf(0xCA.toByte(), 0xFE.toByte(), 0xBA.toByte(), 0xBE.toByte(), 0, 0, 0, 2))
            setExecutable(true)
        }
    }

    override fun tearDown() {
        try { FileUtil.delete(scratch) } finally { super.tearDown() }
    }

    /** A fake lipo that writes the requested output, and a thin biber that answers `--version` with [versionExit]. */
    private fun copy(osName: String = "Mac OS X", osArch: String = "aarch64", biber: File? = universalBiber, versionExit: Int = 0) =
        BiberThinCopy(
            osName = osName,
            osArch = osArch,
            cacheRoot = File(scratch, "cache"),
            locateBiber = { biber },
            run = { command ->
                commands += command
                if (command[0] == "/usr/bin/lipo") {
                    File(command[command.indexOf("-output") + 1]).writeText("thin")
                    BiberThinCopy.ProcessOutput(0, "")
                } else {
                    BiberThinCopy.ProcessOutput(versionExit, if (versionExit == 0) "biber version: 2.21" else "Segmentation fault")
                }
            }
        )

    fun testMakesAndVerifiesAThinCopyOfTheNativeSlice() {
        val outcome = copy().prepare("ignored")
        assertTrue(outcome.toString(), outcome is BiberThinCopy.Outcome.Ready)
        val dir = (outcome as BiberThinCopy.Outcome.Ready).dir
        assertTrue(File(dir, "biber").canExecute())
        assertEquals(listOf("/usr/bin/lipo", universalBiber.path, "-thin", "arm64"), commands[0].take(4))
        assertTrue(commands[1][0].startsWith(dir.path))
        assertEquals("--version", commands[1][1])
        assertEquals("no temporary files are left behind", listOf("biber"), dir.list()!!.toList())
    }

    fun testAnExistingCopyIsReusedWithoutRunningAnything() {
        val dir = (copy().prepare(null) as BiberThinCopy.Outcome.Ready).dir
        commands.clear()
        assertEquals(dir, copy().existingCopy(null))
        assertEquals(BiberThinCopy.Outcome.Ready(dir), copy().prepare(null))
        assertTrue(commands.isEmpty())
    }

    fun testIntelMacsGetTheX8664Slice() {
        copy(osArch = "x86_64").prepare(null)
        assertEquals("x86_64", commands[0][3])
    }

    fun testABrokenThinCopyIsNotCached() {
        val outcome = copy(versionExit = 139).prepare(null)
        assertTrue(outcome is BiberThinCopy.Outcome.Unavailable)
        assertTrue((outcome as BiberThinCopy.Outcome.Unavailable).reason.contains("Segmentation fault"))
        assertNull(copy().existingCopy(null))
    }

    fun testNothingHappensOffMacOs() {
        for (os in listOf("Linux", "Windows 11")) {
            assertNull(copy(osName = os).existingCopy(null))
            assertTrue(copy(osName = os).prepare(null) is BiberThinCopy.Outcome.Unavailable)
        }
        assertTrue(commands.isEmpty())
    }

    fun testANonUniversalBiberIsLeftAlone() {
        val thin = File(scratch, "thin/biber").apply { parentFile.mkdirs(); writeBytes(byteArrayOf(0xCF.toByte(), 0xFA.toByte(), 0xED.toByte(), 0xFE.toByte())); setExecutable(true) }
        assertNull(copy(biber = thin).existingCopy(null))
        assertTrue(copy(biber = thin).prepare(null) is BiberThinCopy.Outcome.Unavailable)
        assertTrue(commands.isEmpty())
    }

    fun testFindOnPathResolvesTheFirstExecutableBiber() {
        val path = listOf(File(scratch, "empty").path, universalBiber.parent).joinToString(File.pathSeparator)
        assertEquals(universalBiber.canonicalFile, BiberThinCopy.findOnPath(path))
        assertNull(BiberThinCopy.findOnPath(File(scratch, "empty").path))
    }
}
