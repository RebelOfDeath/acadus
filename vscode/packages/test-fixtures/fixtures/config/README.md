# HOCON comparison cases

`typesafe-1.4.3.json` holds 115 HOCON cases (the input files of each layer, optional typed reads) with
the output Typesafe Config 1.4.3 produced for each, built the way `AcadusConfig.buildConfig` builds its
configuration. It is the snapshot of the HOCON spike.

- Source: `spikes/hocon/snapshots/typesafe-1.4.3.json` in this repository (cases in
  `spikes/hocon/scripts/cases.mjs`, oracle in `spikes/hocon/java/Dump.java`).
- Regenerate it with `npm run snapshot` in `spikes/hocon` (needs Java). Never edit it by hand.
- Used by `packages/core/test/config/typesafeSnapshot.test.ts`, which runs every case through the
  `ConfigReader` and lists the known divergences.
