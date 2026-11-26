# Licensing notes for the bundled ACM files

- `acmart.cls` is generated (via `tex acmart.ins`) from `source/acmart.dtx`, distributed by the
  ACM `acmart` LaTeX package (CTAN, https://ctan.org/pkg/acmart) under the LaTeX Project Public
  License (LPPL). The LPPL requires that a distribution of the generated `.cls` keep the original
  `.dtx`/`.ins` source files alongside it — that's why `source/acmart.dtx` and `source/acmart.ins`
  are kept here, even though `ProjectScaffolder` only copies `acmart.cls` into a user's project.
- `ACM-Reference-Format.bst` is public domain (see its own header).
- Do not hand-edit `acmart.cls` — regenerate it from an updated `acmart.dtx` instead, per the
  package's own instructions.
