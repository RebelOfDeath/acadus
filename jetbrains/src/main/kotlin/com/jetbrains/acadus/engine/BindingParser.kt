package com.jetbrains.acadus.engine

import com.intellij.openapi.util.TextRange
import com.intellij.openapi.vfs.VirtualFile
import com.jetbrains.acadus.model.BindingParseResult
import com.jetbrains.acadus.model.Binding

interface BindingParser {
    fun parseFile(file: VirtualFile): BindingParseResult
    fun parseAll(): BindingParseResult
    fun rangeFor(binding: Binding, file: VirtualFile): TextRange?
    fun acceptsFile(file: VirtualFile): Boolean
}
