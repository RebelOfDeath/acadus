# PyCharm project settings files

Project-level files of the Acadus plugin for PyCharm, for the tests of `Acadus: Import Settings from PyCharm`
(decision L2). The VS Code extension reads only `.idea/acadus.xml` and `.idea/acadus-runner.xml` of a
project. Do not edit these files.

| Folder | Source | Notes |
|---|---|---|
| `iris-classification/.idea/acadus.xml` | `acadus-plugin/python/examples/iris-classification/.idea/acadus.xml`, plugin commit d4e8d2c plus its working tree (the `python/examples` folder is untracked there) | Copied unchanged. A real file written by the plugin: only options that differ from the defaults are in it. |
| `synthetic/.idea/acadus-runner.xml` | none: written by hand from the `AcadusRunnerSettings.State` class in `settings/RunnerSettings.kt` | No real `acadus-runner.xml` exists in the plugin repository or its examples. The layout is the one IntelliJ writes for a state class with two string options. |

No `.idea/acadus.xml` exists for `acadus-demo`, and the IDE-level files under `options/` are never read.
