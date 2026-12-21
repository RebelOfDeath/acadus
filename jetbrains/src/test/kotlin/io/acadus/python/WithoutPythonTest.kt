package io.acadus.python

import com.intellij.openapi.components.service
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.adapters.ExecutionService
import io.acadus.engine.ArtifactManifestParser
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.PythonSupport
import io.acadus.engine.ScriptLanguage
import io.acadus.engine.ScriptOutputs
import io.acadus.model.Producer

/**
 * Runs only in an IDE without the Python plugin (`./gradlew testWithoutPython`, IntelliJ IDEA). The plugin
 * has to load there, and what does not read Python code has to work.
 */
class WithoutPythonTest : BasePlatformTestCase() {

    fun testThePythonPluginIsNotThere() {
        assertNull(PythonSupport.find())
        try {
            Class.forName("com.jetbrains.python.psi.PyFile")
            fail("the Python plugin is installed in this IDE")
        } catch (_: ClassNotFoundException) {
        }
    }

    fun testTheServicesLoad() {
        assertNotNull(project.service<ProvenanceGraphService>())
        assertNotNull(project.service<ExecutionService>())
    }

    fun testPythonScriptsAreNotReadButTheOtherLanguagesAre() {
        assertFalse(ScriptOutputs.supports(ScriptLanguage.PYTHON))
        assertTrue(ScriptOutputs.supports(ScriptLanguage.R))
        val script = myFixture.addFileToProject("scripts/fit.R", "ggsave(\"out/fit.png\")\nwrite.csv(res, \"out/res.csv\")\n").virtualFile
        assertEquals(listOf("out/fit.png", "out/res.csv"), ScriptOutputs.detect(project, script).map { it.path })
        val python = myFixture.addFileToProject("scripts/fit.py", "plt.savefig('out/fit.png')\n").virtualFile
        assertEquals(emptyList<Any>(), ScriptOutputs.detect(project, python))
    }

    fun testTheInterpreterOfAPythonProducerIsNotTheJdk() {
        val producer = Producer(id = "p", script = "scripts/p.py", artifacts = emptyList())
        val interpreter = project.service<ExecutionService>().configuredInterpreter(producer)
        assertTrue("no interpreter from the project's JDK: $interpreter", interpreter == null || !interpreter.contains("jdk", ignoreCase = true))
    }

    fun testTheManifestParses() {
        val result = ArtifactManifestParser(project).parseYamlContent(
            "version: 2\nproducers:\n  - id: a\n    run: {kind: r, script: a.R}\n    artifacts: [{id: x, kind: figure, path: out/x.png}]\n", "manifest.yaml"
        )
        assertEquals("a.R", result.producers.single().script)
    }
}
