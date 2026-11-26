# Java String.format oracle

`oracle.json` holds `{f, v, o}` triples: a format `f`, a double `v` written with `Double.toString`, and the
output `o` of `String.format(Locale.ROOT, f, v)` (`null` where Java throws). `Gen.java` made the full set
(about 11,400 cases) with OpenJDK 26.0.1 on 2026-11-26 (`java Gen.java`); the file keeps every fourth case.
The smallest subnormal double (`4.9E-324`) is left out: Java prints its two shortest digits, JavaScript's
shortest round-trip form has one.

The tests in `packages/core/test/manifest/javaFormat.test.ts` run every case through `javaFormatDouble`.
