import org.jetbrains.intellij.platform.gradle.TestFrameworkType

plugins {
    id("org.jetbrains.kotlin.jvm")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("org.jetbrains.intellij.platform")
    id("org.jetbrains.changelog")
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
        plugin("nl.rubensten.texifyidea", "1.0.0")

        testFramework(TestFrameworkType.Platform)
    }
}
