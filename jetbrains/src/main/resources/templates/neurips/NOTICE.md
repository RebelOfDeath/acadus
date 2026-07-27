# Licensing/provenance notes for the bundled NeurIPS files

- `neurips_2026.sty` and `checklist.tex` are the official, unmodified files from
  `https://media.neurips.cc/Conferences/NeurIPS2026/Formatting_Instructions_For_NeurIPS_2026.zip`
  (retrieved 2026-07-27) -- NOT a third-party mirror. An earlier attempt fetched a GitHub mirror
  (`lizhemin15/NeurIPS-2026-Latex-Unified`) that had added bilingual commentary into the `.sty`
  file; that was discarded in favor of downloading straight from `media.neurips.cc` once the
  correct path was found via the NeurIPS 2026 Call for Papers page (the direct
  `Styles/neurips_2026.sty` path some third-party sites reference returns 404 -- NeurIPS packages
  the current year's files as a single formatting-instructions zip instead).
- `main.tex` is adapted from NeurIPS's own `neurips_2026.tex` shell (same zip): heavily trimmed of
  its explanatory prose, but its real formatting conventions (table/figure caption placement,
  booktabs, the `ack` environment, checklist requirement) are preserved as comments.
- Do not hand-edit `neurips_2026.sty` or `checklist.tex` -- "tweaking the style files may be
  grounds for desk rejection" per NeurIPS's own instructions, and the checklist's questions are
  fixed by the venue.
