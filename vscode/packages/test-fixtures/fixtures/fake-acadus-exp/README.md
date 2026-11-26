# fake-acadus-exp

`acadus-exp` is copied unchanged from the Kotlin plugin's `src/test/testData/fake-acadus-exp/acadus-exp` (acadus-plugin, commit
`d4e8d2c` plus its working tree on 2026-11-26). Never edit it here; copy it again when the plugin's changes.

It is a Python 3 script that stands in for the acadus-exp command line in the tests of `packages/core/src/exec` and
`packages/core/src/exp`. The header of the script lists the files in its own folder that steer it (scenarios, failure modes,
targets, experiments). The tests copy it into a temporary folder first, so its state files never land in this repository.
The helper is `packages/core/test/exp/support/FakeAcadusExp.ts`.
