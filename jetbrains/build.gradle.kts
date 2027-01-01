import java.io.ByteArrayOutputStream
import java.util.zip.ZipFile
import javax.inject.Inject
import org.jetbrains.intellij.platform.gradle.IntelliJPlatformType
import org.jetbrains.intellij.platform.gradle.TestFrameworkType
import org.jetbrains.intellij.platform.gradle.tasks.PrepareSandboxTask
import org.jetbrains.kotlin.gradle.tasks.KotlinCompile

plugins {
    id("org.jetbrains.kotlin.jvm")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("org.jetbrains.intellij.platform")
    id("org.jetbrains.changelog")
}

// TeXiFy IDEA (pre-installed in sandbox) is compiled with Kotlin 2.3.x while this
// project targets 2.1.x. We never import TeXiFy classes directly, so skipping the
// metadata version check is safe; it only affects type-checking TeXiFy symbols.
tasks.withType<KotlinCompile>().configureEach {
    compilerOptions {
        freeCompilerArgs.add("-Xskip-metadata-version-check")
        // Interface defaults as JVM default methods, as the platform and kotlinx-serialization
        // 1.8 are compiled. Without it every @Serializable class calls the deprecated
        // GeneratedSerializer.DefaultImpls bridge, which the Plugin Verifier flags by the dozen.
        freeCompilerArgs.add("-Xjvm-default=all")
    }
}

changelog {
    groups.empty()
    repositoryUrl = providers.gradleProperty("pluginRepositoryUrl")
    versionPrefix = "v"
}

intellijPlatform {
    pluginConfiguration {
        // The "What's New" text on the Marketplace page. A link, because CHANGELOG.md sections run long
        // and use links relative to the repository.
        changeNotes = "See the <a href=\"https://github.com/RebelOfDeath/acadus/blob/main/jetbrains/CHANGELOG.md\">changelog</a>."
        // No upper bound here left verifyPlugin's default IDE selection free to reach into
        // future EAP builds that this plugin was never built or tested against; the Python
        // plugin's classpath doesn't resolve cleanly for the verifier there, failing CI's
        // "Verify plugin" job. Cap to the 2025.3.x to 2026.3.x branches we actually target.
        ideaVersion {
            sinceBuild = "253"
            untilBuild = "263.*"
        }
    }

    publishing {
        // Set only by the release workflow, and only when the repository has the secret.
        token = providers.environmentVariable("PUBLISH_TOKEN")
    }

    pluginVerification {
        // The plugin installs in any IntelliJ-based IDE, and the Python plugin is optional. The
        // Python-free IDEs (IntelliJ IDEA Community, CLion, RustRover) check that nothing outside
        // acadus-python.xml reaches com.jetbrains.python. These are on the 2025.3 branch the plugin
        // is built against. IntelliJ IDEA 2026.3 is the newest branch the plugin supports: JetBrains
        // Marketplace verifies against it too, and refuses a plugin that misses a method added there.
        ides {
            create(IntelliJPlatformType.IntellijIdea, "2025.3.6")
            create(IntelliJPlatformType.PyCharm, "2025.3.6")
            create(IntelliJPlatformType.CLion, "2025.3.6")
            create(IntelliJPlatformType.RustRover, "2025.3.6")
            create(IntelliJPlatformType.IntellijIdea, "2026.3.2")
        }
    }
}

dependencies {
    implementation(libs.snakeyaml)
    // compileOnly: the IDE already ships kotlinx-serialization, and the MCP Server plugin's API
    // (JsonObject, KSerializer lookups for @Serializable tool results) is typed against that copy.
    // Bundling a second copy would load duplicate classes in our plugin classloader and break
    // every type that crosses the boundary with ClassCastException/LinkageError.
    compileOnly(libs.kotlinxSerializationJson)
    implementation(libs.typesafeConfig)
    implementation(libs.pdfbox)

    testImplementation(libs.junit)
    testImplementation(libs.opentest4j)

    intellijPlatform {
        pycharmProfessional("2025.3.6")

        bundledPlugin("Pythonid")
        bundledPlugin("Git4Idea")
        bundledPlugin("com.intellij.modules.json")
        // Optional at runtime (acadus-mcp.xml): Acadus registers its MCP toolsets with the IDE's
        // built-in MCP server so agents connected to the IDE can drive Acadus directly.
        bundledPlugin("com.intellij.mcpServer")

        // Pre-install TeXiFy IDEA in the sandbox so \acadusvalue hover, gutter markers,
        // and inspections work in runIde without a manual install-restart cycle.
        // 0.11.8 is the last release compatible with build 253 (2025.3).
        // 1.0.0 requires build 262+ (2026.2) and would fail to load at runtime.
        plugin("nl.rubensten.texifyidea", "0.11.8")

        testFramework(TestFrameworkType.Platform)
    }
}

/** The largest plugin zip `buildPlugin` accepts. */
val PLUGIN_ZIP_BUDGET = 20L * 1024 * 1024

// Tests in this codebase are plain BasePlatformTestCase (JUnit3-style TestCase) classes with no
// @Test/@RunWith annotations, so JUnit4 @Category filtering wouldn't reliably apply to them.
// Filtering by compiled classname pattern instead works regardless of the underlying runner.
val agentIntegrationTestPattern = "**/*AgentIntegrationTest.class"

// A separate Test task can't just borrow testClassesDirs/classpath from the source set: the
// IntelliJ Platform Gradle Plugin also wires JVM args (e.g. required --add-opens flags) onto
// the `test` task specifically, which a fresh task wouldn't inherit ("Required --add-opens
// options are missing... Make sure Plugin DevKit is installed and enabled" at runtime).
// Reusing the *same* `test` task object and just swapping its include/exclude filter avoids
// re-deriving all of that.
val runningAgentIntegrationTest = gradle.startParameter.taskNames.any {
    it == "agentIntegrationTest" || it.endsWith(":agentIntegrationTest")
}

// Opt-in: runs the real acadus-exp on a tiny project (see the task description for where it looks).
val expIntegrationTestPattern = "**/*ExpIntegrationTest.class"
val runningExpIntegrationTest = gradle.startParameter.taskNames.any {
    it == "expIntegrationTest" || it.endsWith(":expIntegrationTest")
}

// On macOS a test JVM that loads AWT shows up in the Dock and takes the focus from whatever the developer
// is doing. Every test task (test, testWithoutPython and the integration runs) stays a background process.
tasks.withType<Test>().configureEach {
    systemProperty("apple.awt.UIElement", "true")
    systemProperty("java.awt.headless", "true")
}

// Runs in IntelliJ IDEA, which has no Python plugin: the plugin has to load and work without it.
val withoutPythonTestPattern = "**/WithoutPython*Test.class"

tasks.test {
    // Fixtures that tests read from disk (acadus-exp's run-format cases among them) count as inputs,
    // so editing one reruns the tests instead of restoring their earlier result.
    inputs.dir("src/test/testData").withPropertyName("testData")
    if (runningAgentIntegrationTest) {
        setIncludes(listOf(agentIntegrationTestPattern))
        setExcludes(emptyList())
        outputs.upToDateWhen { false } // depends on live external state; never cache
    } else if (runningExpIntegrationTest) {
        setIncludes(listOf(expIntegrationTestPattern))
        setExcludes(emptyList())
        outputs.upToDateWhen { false } // depends on the installed acadus-exp; never cache
    } else {
        exclude(expIntegrationTestPattern)
        // Needs an IDE without the Python plugin: see testWithoutPython.
        exclude(withoutPythonTestPattern)
        // Agent-integration tests shell out to a real `claude` CLI, Python, and LaTeX
        // toolchain; they must never run as part of the regular test suite.
        exclude(agentIntegrationTestPattern)
    }
}

tasks.register("agentIntegrationTest") {
    group = "verification"
    description = "Runs the end-to-end Claude Code agent integration test. Not part of " +
        "check/build: it shells out to a real `claude` CLI (real Anthropic usage), and needs " +
        "python3+numpy and a LaTeX toolchain (latexmk) on PATH. Skips gracefully if any of " +
        "those are unavailable. Can take several minutes."
    dependsOn(tasks.test)
}

tasks.register("expIntegrationTest") {
    group = "verification"
    description = "Runs the plugin against the real acadus-exp on a tiny project: a run, its record, and the " +
        "fingerprint the plugin computes for the same inputs. Not part of check/build. Looks for " +
        "ACADUS_EXP_EXECUTABLE, then ../exp/.venv/bin/acadus-exp, then PATH and " +
        "~/.local/bin; skips without one."
    dependsOn(tasks.test)
}

// The tests that need an IDE without the Python plugin, run in IntelliJ IDEA:
//   ./gradlew testWithoutPython
intellijPlatformTesting {
    testIde {
        register("testWithoutPython") {
            type = IntelliJPlatformType.IntellijIdea
            version = "2025.3.6"
            plugins {
                bundledPlugin("Git4Idea")
                bundledPlugin("com.intellij.modules.json")
                bundledPlugin("com.intellij.mcpServer")
            }
            task {
                useJUnit()
                testClassesDirs = sourceSets.test.get().output.classesDirs
                classpath += sourceSets.test.get().runtimeClasspath
                setIncludes(listOf(withoutPythonTestPattern))
                setExcludes(emptyList())
            }
        }
    }
}

dependencies {
    intellijPlatform {
        testFramework(TestFrameworkType.Platform, configurationName = "intellijPlatformTestDependencies_testWithoutPython")
    }
}

// A sandbox IDE for the documentation screenshots, in the look the docs show: Material Theme
// UI's GitHub Dark with Atom Material Icons. Both only support 2026.2, so this sandbox runs
// PyCharm 2026.2 with TeXiFy 1.x, plus the Robot Server plugin that the screenshot driver
// (src/screenshotUiTest/driver/) talks to on port 8082. Not part of build or check:
//   ./gradlew screenshotIde
intellijPlatformTesting {
    runIde {
        register("screenshotIde") {
            type = IntelliJPlatformType.PyCharmProfessional
            version = "2026.2.3"
            task {
                jvmArgumentProviders += CommandLineArgumentProvider {
                    listOf(
                        "-Drobot-server.port=8082",
                        "-Didea.trust.all.projects=true",
                        "-Djb.consents.confirmation.enabled=false",
                        "-Djb.privacy.policy.text=<!--999.999-->",
                        "-Dide.show.tips.on.startup.default.value=false",
                        "-Dide.mac.message.dialogs.as.sheets=false"
                    )
                }
                // The theme, accent, and editor scheme, so the sandbox opens already styled.
                val ideConfig = layout.projectDirectory.dir("src/screenshotUiTest/ide-config")
                val configDir = sandboxConfigDirectory
                doFirst {
                    ideConfig.asFile.copyRecursively(configDir.get().asFile, overwrite = true)
                }
            }
            plugins {
                robotServerPlugin()
                plugin("com.chrisrm.idea.MaterialThemeUI", "13.1.0")
                plugin("com.mallowigi", "210.0.2")
                plugin("nl.rubensten.texifyidea", "1.1.1")
            }
        }
    }
}

// ---- The pages of the TikZ diagram editor and the slide editor
//
// The pages are those of the VS Code extension: TypeScript in ../vscode, built by esbuild.<name>.mjs into
// ../vscode/packages/extension/media/webview/<name>. They go into the plugin as lib/acadus-<name>-page.jar, through
// prepareSandbox, so compiling and testing the Kotlin code never runs npm. -Pacadus.tikzPage says how, for both:
//
//   auto      (default) build it with Node.js 22 or later, running `npm ci` in ../vscode first if needed.
//             Without Node.js, take a page that was built before, else leave the editor out: the plugin then
//             says why when it is asked to open one.
//   require   build it, or fail. CI and releases use this, and publishPlugin implies it.
//   prebuilt  copy the pages that are already built, without running npm.
//   skip      leave the editors out.
abstract class EditorPageTask @Inject constructor(private val exec: ExecOperations, private val files: FileSystemOperations) : DefaultTask() {
    @get:Input
    abstract val mode: Property<String>

    /** The page's folder and build script are named after it. */
    @get:Input
    abstract val page: Property<String>

    /** What the editor is called in messages. */
    @get:Input
    abstract val editor: Property<String>

    /** Files without which the page does not work or may not be shipped. */
    @get:Input
    abstract val required: ListProperty<String>

    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val sources: ConfigurableFileCollection

    @get:Internal
    abstract val vscodeDir: DirectoryProperty

    @get:OutputDirectory
    abstract val output: DirectoryProperty

    private val windows = System.getProperty("os.name").startsWith("Windows")

    private fun command(vararg words: String): List<String> = if (windows) listOf("cmd", "/c", *words) else words.toList()

    /** Why Node.js cannot be used, or null when it can. */
    private fun nodeProblem(): String? {
        val out = ByteArrayOutputStream()
        val status = runCatching {
            exec.exec {
                commandLine(command("node", "--version"))
                standardOutput = out
                isIgnoreExitValue = true
            }.exitValue
        }.getOrNull()
        if (status != 0) return "Node.js was not found on PATH"
        val major = out.toString().trim().removePrefix("v").substringBefore('.').toIntOrNull() ?: 0
        return if (major < 22) "Node.js ${out.toString().trim()} is older than 22" else null
    }

    private fun build(): String? {
        nodeProblem()?.let { return it }
        val vscode = vscodeDir.get().asFile
        return runCatching {
            if (!vscode.resolve("node_modules/esbuild").isDirectory) {
                logger.lifecycle("Installing the npm packages of ../vscode to build the ${editor.get()} page (-Pacadus.tikzPage=skip leaves it out)")
                exec.exec {
                    workingDir = vscode
                    commandLine(command("npm", "ci", "--no-audit", "--no-fund"))
                }
            }
            exec.exec {
                workingDir = vscode.resolve("packages/webview-ui")
                commandLine(command("node", "esbuild.${page.get()}.mjs", "--production"))
            }
            null
        }.getOrElse { "the npm build failed (${it.message})" }
    }

    @TaskAction
    fun run() {
        val target = output.get().asFile
        files.delete { delete(target) }
        target.mkdirs()
        val mode = mode.get()
        if (mode == "skip") return
        val source = vscodeDir.get().asFile.resolve("packages/extension/media/webview/${page.get()}")
        val built = source.resolve("editor.js").isFile
        val problem = when (mode) {
            "prebuilt" -> if (built) null else "no page is built in $source"
            else -> build()
        }
        if (problem != null) {
            if (mode != "auto") throw GradleException("The ${editor.get()} page cannot be built: $problem.")
            if (!source.resolve("editor.js").isFile) {
                logger.warn("The plugin is built WITHOUT the ${editor.get()}: $problem.")
                return
            }
            logger.warn("The ${editor.get()} page was not rebuilt ($problem). Using the one already in $source.")
        }
        files.copy {
            from(source) { exclude("**/*.map") }
            into(target.resolve("${page.get()}-page"))
        }
        required.get().forEach {
            if (!target.resolve("${page.get()}-page/$it").isFile) throw GradleException("The ${editor.get()} page lacks $it.")
        }
    }
}

val publishing = gradle.startParameter.taskNames.any { it == "publishPlugin" || it.endsWith(":publishPlugin") }

fun editorPage(name: String, editorName: String, needed: List<String>, sources: List<String>): Pair<TaskProvider<EditorPageTask>, TaskProvider<Jar>> {
    val vscode = layout.projectDirectory.dir("../vscode")
    val page = tasks.register<EditorPageTask>("${name}Page") {
        group = "build"
        description = "Builds the page of the $editorName from ../vscode. See -Pacadus.tikzPage."
        val requested = providers.gradleProperty("acadus.tikzPage").orElse("auto").get()
        require(requested in listOf("auto", "require", "prebuilt", "skip")) { "acadus.tikzPage is auto, require, prebuilt or skip" }
        mode.set(if (publishing) "require" else requested)
        this.page.set(name)
        editor.set(editorName)
        required.set(needed)
        vscodeDir.set(vscode)
        output.set(layout.buildDirectory.dir("$name-page"))
        this.sources.from(vscode.file("package-lock.json"), vscode.file("packages/webview-ui/esbuild.$name.mjs"))
        this.sources.from(sources.map { vscode.dir("packages/$it") })
        // A build that left the page out tries again, and a copied page is read again.
        val built = layout.buildDirectory.file("$name-page/$name-page/editor.js")
        outputs.upToDateWhen { mode.get() != "prebuilt" && built.get().asFile.isFile }
    }
    val jar = tasks.register<Jar>("${name}PageJar") {
        group = "build"
        description = "The $editorName page as a jar of resources."
        archiveFileName.set("acadus-$name-page.jar")
        destinationDirectory.set(layout.buildDirectory.dir("$name-page-jar"))
        from(page)
    }
    return page to jar
}

val (tikzPage, tikzPageJar) = editorPage(
    "tikz", "TikZ diagram editor",
    listOf("editor.js", "editor.css", "engine/engine.mjs", "engine/notices/README.md", "LICENSE-tikz-editor.md"),
    listOf(
        "webview-ui/src/tikz", "webview-ui/src/kit", "webview-ui/src/protocol",
        "tikz-engine/src", "tikz-engine/vendor", "tikz-engine/notices", "tikz-engine/esbuild.mjs",
    ),
)

val (slidesPage, slidesPageJar) = editorPage(
    "slides", "slide editor",
    listOf("editor.js", "editor.css", "pdf.worker.js", "LICENSE-pdfjs.md"),
    listOf("webview-ui/src/slides", "webview-ui/src/tikz", "webview-ui/src/pdf", "webview-ui/src/kit", "webview-ui/src/protocol", "slides/src"),
)

// Both may have to install the npm packages first.
slidesPage.configure { mustRunAfter(tikzPage) }

tasks.named<PrepareSandboxTask>("prepareSandbox") {
    listOf(tikzPageJar, slidesPageJar).forEach { jar -> from(jar) { into(pluginName.map { "$it/lib" }) } }
}

// The plugin zip stays small enough to download quickly, and carries the engine's licence notices.
val checkPluginSize = tasks.register("checkPluginSize") {
    val zip = tasks.named<Zip>("buildPlugin").flatMap { it.archiveFile }
    inputs.file(zip)
    doLast {
        val file = zip.get().asFile
        val bytes = file.length()
        logger.lifecycle("Plugin zip: $bytes bytes")
        if (bytes > PLUGIN_ZIP_BUDGET) throw GradleException("${file.name} is $bytes bytes, over the budget of $PLUGIN_ZIP_BUDGET.")
        ZipFile(file).use { archive ->
            val pages = archive.entries().asSequence().map { it.name }.filter { it.endsWith("-page.jar") }.toList()
            for (page in listOf("tikz", "slides")) {
                if (pages.none { it.endsWith("lib/acadus-$page-page.jar") }) logger.warn("${file.name} has no $page page.")
            }
        }
    }
}

tasks.named("buildPlugin") { finalizedBy(checkPluginSize) }
