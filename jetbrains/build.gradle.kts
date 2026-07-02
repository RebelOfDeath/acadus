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

    testImplementation(libs.junit)
    testImplementation(libs.opentest4j)

    intellijPlatform {
        pycharmCommunity("2024.2")

        bundledPlugin("PythonCore")
        bundledPlugin("org.intellij.plugins.markdown")
        bundledPlugin("Git4Idea")

        testFramework(TestFrameworkType.Platform)
    }
}
