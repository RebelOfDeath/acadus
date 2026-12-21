# acadus-exp environment identity cases

`cases.json` is copied unchanged from `exp/fixtures/identity/cases.json` of this repository (acadus-exp commit
`c4c7a7d`, "Add identity fixtures generated from acadus-exp for the language kinds and toolchain"). It holds the
environment identity strings that acadus-exp records for producers of the `r`, `julia`, `matlab`, `octave` and
`stata` kinds and for `command` producers with a `toolchain`, with the project files and the probe outputs that
lead to each string. The case format is described in `exp/fixtures/identity/README.md`.

Never edit it here. To update it, run `exp/fixtures/identity/generate.py`, copy the file again, and change the
commit above.
