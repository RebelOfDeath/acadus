package com.jetbrains.acadus.adapters.kb

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import java.io.File
import java.nio.file.Files

/** One server per knowledge base, shared by leases, stopped with the last one. */
class KbWebServerRegistryTest : BasePlatformTestCase() {

    private lateinit var dir: File
    private lateinit var fake: FakeAcadusKb
    private lateinit var registry: KbWebServerRegistry

    override fun setUp() {
        super.setUp()
        dir = Files.createTempDirectory("acadus-kb-web").toFile()
        fake = FakeAcadusKb(dir)
        registry = KbWebServerRegistry()
    }

    override fun tearDown() {
        try {
            registry.dispose()
            dir.deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private fun kb(name: String): File = File(dir, name).apply { mkdirs() }

    fun testProjectsOnOneKnowledgeBaseShareItsServer() {
        val root = kb("literature")

        val first = registry.acquire(root, fake.executable.path)
        val second = registry.acquire(File(root, "../literature"), fake.executable.path)

        assertSame(first, second)
        assertEquals(2, registry.leases(root))
        assertNotSame(8421, first.port)
        assertEquals(1, fake.calls().count { "serve" in it })
    }

    fun testDifferentKnowledgeBasesGetTheirOwnPortAndToken() {
        val a = registry.acquire(kb("a"), fake.executable.path)
        val b = registry.acquire(kb("b"), fake.executable.path)

        assertTrue(a.port != b.port)
        assertTrue(a.token != b.token)
        assertEquals("${a.origin}/#/paper/x2024y-abc", a.url("paper/x2024y-abc"))
    }

    fun testTheLastReleaseStopsTheServer() {
        val root = kb("literature")
        val server = registry.acquire(root, fake.executable.path)
        registry.acquire(root, fake.executable.path)
        val key = KbWebServerRegistry.key(root)

        registry.release(key)
        assertTrue(server.isAlive)

        registry.release(key)
        assertTrue(server.handler.waitFor(10_000))
        assertNull(registry.running(root))
    }

    fun testACrashedServerIsRestartedWithoutCountingTheLeaseTwice() {
        val root = kb("literature")
        val server = registry.acquire(root, fake.executable.path)
        // A crash, simulated by killing the process tree: a graceful stop is a SIGINT, which a
        // process started from a background shell ignores, and on macOS the framework Python's
        // launcher would then die alone and orphan the interpreter it spawned.
        com.intellij.execution.process.OSProcessUtil.killProcessTree(server.handler.process)
        assertTrue(server.handler.waitFor(10_000))

        val restarted = registry.acquire(root, fake.executable.path, alreadyLeased = true)

        assertNotSame(server, restarted)
        assertTrue(restarted.isAlive)
        assertEquals(1, registry.leases(root))
    }
}
