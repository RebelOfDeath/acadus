# Acadus for JetBrains IDEs

[![Build](https://github.com/RebelOfDeath/acadus/actions/workflows/jetbrains.yml/badge.svg)](https://github.com/RebelOfDeath/acadus/actions/workflows/jetbrains.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)

Acadus keeps a research manuscript in step with the code that produced its results. It knows which
script produced each figure and number in the paper, marks them stale when the script or its inputs
change, reruns the script, writes the new value into the LaTeX source, and shows which
claims in the text no longer hold. Every figure and number traces back to the code, data, and
commit behind it.

This is the JetBrains plugin of [Acadus](https://github.com/RebelOfDeath/acadus). The same project
has a VS Code extension, a Claude Code plugin, and a command line tool.

Its diagram editor shows a `tikzpicture` on a canvas and writes changes back into the TikZ source (see
[Diagrams](https://acadus.io/docs/diagrams.html)). The engine of the editor comes from
[TikZ Editor](https://github.com/DominikPeters/tikz-editor) by Dominik Peters, MIT License.

Its slide editor shows a Beamer deck as slides and writes changes back into the `.tex` file (see
[Slides](https://acadus.io/docs/slides.html)).

## Install

The plugin installs in IntelliJ-based IDEs on the 2025.3 to 2026.3 builds: IntelliJ IDEA, PyCharm, CLion,
RustRover, GoLand, WebStorm, DataSpell, RubyMine and PhpStorm. Its compatibility with IntelliJ IDEA, PyCharm,
CLion and RustRover is checked with the Plugin Verifier. The Python plugin is optional. Without it, Acadus
does not read Python code (the Declare as artifact intention, and output detection in Python scripts), and
everything else works.

- From JetBrains Marketplace: **Settings > Plugins > Marketplace**, search for "Acadus", then
  restart the IDE.
- From a release: download `Acadus-<version>.zip` from the
  [releases page](https://github.com/RebelOfDeath/acadus/releases), open **Settings > Plugins**,
  click the gear icon, choose **Install Plugin from Disk...**, and restart.

A TeX distribution with `latexmk` compiles the PDF. The Claude Code CLI powers prose rewrites. The
[install page](https://acadus.io/docs/install.html) lists everything else.

## First steps

1. **Tools > Acadus > Initialize Research Project...** creates `.acadus/`, the folders, and a
   manuscript.
2. Right-click a script and choose **Acadus > Register as Producer**. It reads Python (with the Python plugin),
   R, Julia, MATLAB or Octave, and Stata scripts. The built-in runner runs Python; the other languages run
   through acadus-exp.
3. Bind its outputs in the manuscript with `\acadusvalue{acc}` or a `% acadus:figure id=...` comment.
4. Change the script, run **Regenerate All Stale Artifacts**, check the claims it reports, and compile.

The [quick start](https://acadus.io/docs/quickstart.html) walks through a full example.

## Documentation

The guide is at [acadus.io/docs](https://acadus.io/docs/). In the IDE, **Help > Acadus Documentation**
opens it, and F1 in the Acadus tool window opens the page for what you are looking at.

## Build from source

```sh
./gradlew runIde         # PyCharm Professional with the plugin, in a sandbox
./gradlew check          # all tests and checks
./gradlew buildPlugin    # the plugin ZIP in build/distributions/
./gradlew verifyPlugin   # compatibility with IntelliJ IDEA (2025.3 and 2026.3), PyCharm, CLion and RustRover
./gradlew testWithoutPython   # tests that run in IntelliJ IDEA, which has no Python plugin
```

Run these from the `jetbrains/` folder of the repository. See the
[contributing guide](https://github.com/RebelOfDeath/acadus/blob/main/CONTRIBUTING.md).

## License

Apache License 2.0. See [LICENSE](LICENSE).
