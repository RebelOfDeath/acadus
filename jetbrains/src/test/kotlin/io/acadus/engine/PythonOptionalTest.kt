package io.acadus.engine

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import java.io.File
import java.util.zip.ZipFile

/**
 * The Python plugin is an optional dependency. Every class that imports `com.jetbrains.python` has to
 * be reachable only through `acadus-python.xml`, or the plugin fails to load in an IDE without Python.
 */
class PythonOptionalTest : BasePlatformTestCase() {

    /** The folder or jar the plugin's classes are loaded from, found through one of them. */
    private val main: File get() {
        val url = ScriptLanguage::class.java.getResource("ScriptLanguage.class")!!
        val path = url.toString()
        return if (url.protocol == "jar") File(java.net.URI(path.substringAfter("jar:").substringBefore("!/")))
        else File(java.net.URI(path.removeSuffix("io/acadus/engine/ScriptLanguage.class")))
    }

    private fun classBytes(): Sequence<Pair<String, ByteArray>> =
        if (main.isDirectory) {
            main.walkTopDown().filter { it.isFile && it.name.endsWith(".class") }
                .map { it.relativeTo(main).path.replace(File.separatorChar, '/') to it.readBytes() }
        } else {
            ZipFile(main).use { zip ->
                zip.entries().asSequence().filter { it.name.endsWith(".class") }.map { it.name to zip.getInputStream(it).readBytes() }.toList().asSequence()
            }
        }

    fun testOnlyTheClassesOfTheOptionalPythonModuleReferencePythonPlugin() {
        val needle = "com/jetbrains/python".toByteArray()
        val classes = classBytes().toList()
        assertTrue("found the plugin's classes in $main", classes.any { it.first.startsWith("io/acadus/engine/ScriptLanguage") })
        val offenders = classes
            .filter { (name, _) -> !name.startsWith("io/acadus/python/") }
            .filter { (_, bytes) -> indexOf(bytes, needle) >= 0 }
            .map { it.first }
        assertEquals("classes outside io.acadus.python that reference com.jetbrains.python", emptyList<String>(), offenders)
        assertTrue("the Python module has the classes that do", classes.any { (name, bytes) -> name.startsWith("io/acadus/python/") && indexOf(bytes, needle) >= 0 })
    }

    fun testThePluginDescriptorDependsOnPythonOptionally() {
        val plugin = resource("META-INF/plugin.xml")
        assertFalse("no required dependency on python", Regex("<depends>\\s*com\\.intellij\\.modules\\.python").containsMatchIn(plugin))
        assertTrue(plugin.contains("<depends optional=\"true\" config-file=\"acadus-python.xml\">com.intellij.modules.python</depends>"))

        val python = resource("META-INF/acadus-python.xml")
        val classes = Regex("(?:implementation|implementationClass|className)=\"([^\"]+)\"|<className>([^<]+)</className>").findAll(python)
            .map { it.groupValues[1].ifEmpty { it.groupValues[2] } }.toList()
        assertTrue("acadus-python.xml registers the Python support and the intention: $classes", classes.size >= 2)
        // Nothing in the main descriptor names a Python language extension.
        assertFalse(plugin.contains("<language>Python</language>"))
    }

    fun testThePythonModuleLoadsWhereThePythonPluginIsInstalled() {
        // The tests run in PyCharm, so acadus-python.xml is loaded and the extension is there.
        assertNotNull(PythonSupport.find())
    }

    private fun resource(path: String): String =
        ScriptLanguage::class.java.classLoader.getResourceAsStream(path)!!.bufferedReader().readText()

    private fun indexOf(haystack: ByteArray, needle: ByteArray): Int {
        outer@ for (i in 0..haystack.size - needle.size) {
            for (j in needle.indices) if (haystack[i + j] != needle[j]) continue@outer
            return i
        }
        return -1
    }
}
