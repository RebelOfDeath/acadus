# Plugin test data

Files copied unchanged from the Kotlin plugin's `src/test/testData/` (acadus-plugin, commit `d4e8d2c` plus its
working tree on 2026-11-26). Never edit them here; copy them again when the plugin's change.

| Folder | Source | Original source |
|---|---|---|
| `manifest/` | `testData/manifest/` | written for the plugin's manifest parser tests |
| `acceptance/.acadus/manifest.yaml` | `testData/acceptance/.acadus/manifest.yaml` | plugin acceptance project |
| `run-format/records/`, `run-format/exports/`, `run-format/README.md` | `testData/run-format/` | acadus-exp `fixtures/run-format/` at commit `830f17cfa62580180d6bee45c10b84dc3f06c960` (see the README in that folder) |
| `implementation/` | `testData/implementation/` | acadus-exp `src/acadus_exp/schema/implementation-1.schema.json` at commit `d6edd36f22ec960f69c080544a74a90544329807` |
| `trajectory/` | `testData/trajectory/` | recorded from acadus-kb at commit `2ed7d78` (`ideation trajectory` and `ideation result show`, see the README in that folder) |

The schema tests in `packages/core/test/schemas` read these files.
