# Java glob oracle

`oracle.json` holds `[glob, path, matches]` triples from the JDK's `FileSystems.getDefault().getPathMatcher("glob:" + glob).matches(Paths.get(path))`
(`false` where the JDK rejects the pattern), made by `GenGlob.java` with OpenJDK 26.0.1 on 2026-11-26 (`java GenGlob.java`).
`packages/core/test/graph/glob.test.ts` runs every case through `compileGlob`.
