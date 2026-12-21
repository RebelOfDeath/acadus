# HOCON comparison cases

`typesafe-1.4.3.json` holds 115 HOCON cases (the input files of each layer, optional typed reads) with
the output Typesafe Config 1.4.3 produced for each, built the way `AcadusConfig.buildConfig` builds its
configuration.

- Source: a small Java program run against Typesafe Config 1.4.3 (one of the cases, then the
  dumped configuration). Never edit the JSON by hand.
- Used by `packages/core/test/config/typesafeSnapshot.test.ts`, which runs every case through the
  `ConfigReader` and lists the known divergences.

The Kotlin plugin uses Typesafe Config 1.4.10. Running the 115 cases against 1.4.10 gives the same
resolved configuration, layer failures, api-key handling and typed reads as 1.4.3 for every case, so
the snapshot keeps its name. Regenerate it, and rename it, if a later release changes a case.
