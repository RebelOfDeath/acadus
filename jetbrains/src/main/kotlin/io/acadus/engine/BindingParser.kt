package io.acadus.engine

import com.intellij.openapi.util.TextRange
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.model.BindingParseResult
import io.acadus.model.Binding

interface BindingParser {
    fun parseFile(file: VirtualFile): BindingParseResult
    fun parseAll(): BindingParseResult
    fun rangeFor(binding: Binding, file: VirtualFile): TextRange?
    fun acceptsFile(file: VirtualFile): Boolean
}
