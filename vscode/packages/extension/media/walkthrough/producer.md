# Register a producer

A producer is a script that writes outputs the manuscript uses, such as `savefig`, `to_csv` or `json.dump`. The script can be Python, R (`.R`), Julia (`.jl`), MATLAB or Octave (`.m`) or Stata (`.do`). Acadus scans the file for those calls, shows what it found, and writes the producer into `.acadus/manifest.yaml` after you confirm.

You can also edit the manifest by hand. The format is the same one the JetBrains plugin writes.
