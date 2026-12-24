package io.acadus.engine.latex

import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.roots.ProjectFileIndex
import com.intellij.openapi.vfs.VfsUtilCore
import java.io.File

/**
 * Every `.bib` file of the project, in the walk order of the `.tex` files. A folder that is not set up for Acadus
 * names no bibliography, so this is how its references are found. TypeScript: `projectBibFiles`.
 */
fun projectBibFiles(project: Project): List<File> = ReadAction.compute<List<File>, RuntimeException> {
    val base = project.guessProjectDir() ?: return@compute emptyList()
    val index = ProjectFileIndex.getInstance(project)
    val found = mutableListOf<File>()
    VfsUtilCore.iterateChildrenRecursively(base, { it == base || TexFiles.shouldEnter(it, index) }) { file ->
        if (!file.isDirectory && file.extension?.lowercase() == "bib") found += File(file.path)
        true
    }
    found
}
