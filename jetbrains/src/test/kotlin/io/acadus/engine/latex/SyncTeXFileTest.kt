package io.acadus.engine.latex

import junit.framework.TestCase
import java.io.File
import java.nio.file.Files
import java.util.zip.GZIPOutputStream
import kotlin.math.roundToInt

/** A clicked sentence was marked over the whole of its lines, with the words of the sentences beside it. */
class SyncTeXFileTest : TestCase() {

    // A paragraph on source lines 9 to 11, ended by the blank line 12, on three lines of a column 200 pt wide. With
    // this unit the positions are points. The records inside a word name the line of the glue before it.
    private val text = """
        SyncTeX Version:1
        Input:1:/p/paper/./main.tex
        Input:2:/tex/article.cls
        Output:pdf
        Magnification:1000
        Unit:65782
        X Offset:0
        Y Offset:0
        Content:
        !100
        {1
        [1,30:50,700:200,600,0
        (1,12:50,100:200,7,2
        h1,12:50,100:10,0,0
        x1,12:90,100
        k1,9:94,100:4
        x1,9:120,100
        k1,9:124,100:4
        x1,9:160,100
        k1,10:124,100:-1
        x1,10:180,100
        k1,10:184,100:4
        x1,10:250,100
        k1,10:250,100:0
        )
        (1,12:50,112:200,7,2
        x1,12:80,112
        k1,10:84,112:4
        (1,10:84,112:30,7,0
        x1,10:114,112
        )
        k1,10:118,112:4
        x1,11:160,=
        k1,11:164,112:4
        x1,11:250,112
        k1,12:250,112:0
        )
        (1,12:50,124:200,7,2
        x1,12:70,124
        g1,11:74,124
        x1,11:95,124
        k1,12:250,124:155
        g1,12:250,124
        )
        ]
        }1
        Postamble:
    """.trimIndent()

    private val first = PdfBox(1, 50.0, 102.0, 200.0, 9.0)
    private val all = listOf(first, first.copy(y = 114.0), first.copy(y = 126.0))

    private fun spans(boxes: List<PdfBox>) =
        boxes.map { listOf(it.y.roundToInt(), it.x.roundToInt(), (it.x + it.width).roundToInt()) }

    private fun trim(line: Int, boxes: List<PdfBox> = all, tags: Set<Int> = setOf(1)) =
        spans(SyncTeXFile.parse(text.lineSequence()).trim(boxes, tags, line))

    fun testABandStartsAtTheFirstWordOfTheSourceLineAndEndsAtItsLast() {
        assertEquals(listOf(listOf(102, 60, 120)), trim(9))
        assertEquals(listOf(listOf(102, 124, 250), listOf(114, 50, 114)), trim(10))
        assertEquals(listOf(listOf(114, 118, 250), listOf(126, 50, 95)), trim(11))
    }

    fun testBoxesStayWholeWhenTheFileCannotTell() {
        assertEquals(spans(all), trim(20))
        assertEquals(spans(all), trim(10, tags = setOf(2)))
        val point = PdfBox(1, 50.0, 300.0, 200.0, 10.0)
        assertEquals(listOf(listOf(102, 60, 120), listOf(300, 50, 250)), trim(9, listOf(first, point)))
    }

    fun testDamagedTextIsNoError() {
        assertTrue(SyncTeXFile.parse(sequenceOf(")", "]", "{x", "(1,2:3", "k1,1:5,5:1", "Input:", "")).lines.isEmpty())
    }

    fun testTheCompressedFileBesideThePdfIsReadAndItsInputsAreMatchedByPath() {
        val dir = Files.createTempDirectory("synctex").toFile()
        try {
            assertNull(SyncTeXFile.besides(File(dir, "main.pdf")))
            val gz = File(dir, "main.synctex.gz")
            GZIPOutputStream(gz.outputStream()).use { it.write(text.replace("/p/paper/", "${dir.path}/").toByteArray()) }
            assertEquals(gz, SyncTeXFile.besides(File(dir, "main.pdf")))
            val file = SyncTeXFile.read(gz)
            assertEquals(setOf(1), file.tagsOf(File(dir, "main.tex"), dir))
            assertTrue(file.tagsOf(File(dir, "sub/main.tex"), dir).isEmpty())
        } finally {
            dir.deleteRecursively()
        }
    }
}
