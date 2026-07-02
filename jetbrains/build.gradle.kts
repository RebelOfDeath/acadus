import org.jetbrains.intellij.platform.gradle.TestFrameworkType
import org.jetbrains.kotlin.gradle.tasks.KotlinCompile

plugins {
    id("org.jetbrains.kotlin.jvm")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("org.jetbrains.intellij.platform")
    id("org.jetbrains.changelog")
}

// TeXiFy IDEA (pre-installed in sandbox) is compiled with Kotlin 2.3.x while this
// project targets 2.1.x. We never import TeXiFy classes directly, so skipping the
// metadata version check is safe — it only affects type-checking TeXiFy symbols.
tasks.withType<KotlinCompile>().configureEach {
    compilerOptions {
        freeCompilerArgs.add("-Xskip-metadata-version-check")
    }
}

dependencies {
    implementation(libs.snakeyaml)
    implementation(libs.commonmark)
    implementation(libs.kotlinxSerializationJson)
    implementation(libs.typesafeConfig)
    implementation(libs.pdfbox)

    testImplementation(libs.junit)
    testImplementation(libs.opentest4j)

    intellijPlatform {
        pycharmProfessional("2025.3.6")

        bundledPlugin("Pythonid")
        bundledPlugin("org.intellij.plugins.markdown")
        bundledPlugin("Git4Idea")
        bundledPlugin("com.intellij.modules.json")

        // Pre-install TeXiFy IDEA in the sandbox so \acadusvalue hover, gutter markers,
        // and inspections work in runIde without a manual install-restart cycle.
        // Compiled with Kotlin 2.3.x; -Xskip-metadata-version-check lets us coexist.
        plugin("nl.rubensten.texifyidea", "1.0.0")

        testFramework(TestFrameworkType.Platform)
    }
}
