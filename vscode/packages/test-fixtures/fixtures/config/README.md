# HOCON comparison cases

`typesafe-1.4.3.json` holds 115 HOCON cases (the input files of each layer, optional typed reads) with
the output Typesafe Config 1.4.3 produced for each, built the way `AcadusConfig.buildConfig` builds its
configuration.

- Source: a small Java program run against Typesafe Config 1.4.3 (one of the cases, then the
  dumped configuration). Never edit the JSON by hand.
- Used by `packages/core/test/config/typesafeSnapshot.test.ts`, which runs every case through the
  `ConfigReader` and lists the known divergences.
