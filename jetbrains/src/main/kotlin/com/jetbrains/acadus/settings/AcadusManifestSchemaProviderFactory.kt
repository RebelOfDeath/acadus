package com.jetbrains.acadus.settings

import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.jetbrains.jsonSchema.extension.JsonSchemaFileProvider
import com.jetbrains.jsonSchema.extension.JsonSchemaProviderFactory
import com.jetbrains.jsonSchema.extension.SchemaType

/**
 * A5: Provides the Acadus manifest JSON Schema for `.acadus/manifest.yaml`.
 *
 * EP namespace verified against PyCharm 2024.2 app.jar:
 *   `<extensions defaultExtensionNs="JavaScript.JsonSchema"><ProviderFactory .../>`
 */
class AcadusManifestSchemaProviderFactory : JsonSchemaProviderFactory {
    override fun getProviders(project: Project): List<JsonSchemaFileProvider> =
        listOf(AcadusManifestSchemaProvider())
}

private class AcadusManifestSchemaProvider : JsonSchemaFileProvider {
    override fun getName() = "Acadus manifest"
    override fun getSchemaType() = SchemaType.embeddedSchema

    override fun isAvailable(file: VirtualFile): Boolean =
        file.path.endsWith(".acadus/manifest.yaml")

    override fun getSchemaFile(): VirtualFile? =
        com.intellij.openapi.application.ApplicationManager.getApplication()
            .runReadAction<VirtualFile?> {
                val url = AcadusManifestSchemaProvider::class.java
                    .getResource("/schemas/acadus-manifest.schema.json")
                    ?: return@runReadAction null
                com.intellij.openapi.vfs.VfsUtil.findFileByURL(url)
            }
}
