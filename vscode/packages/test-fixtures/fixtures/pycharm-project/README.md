# pycharm-project

A project that was configured in PyCharm, for the integration suite of `Acadus: Import Settings from
PyCharm`. Tests copy it into a temporary folder before use and never work on it in place.

- Everything outside `.idea/` is a copy of `../tiny-project`.
- `.idea/acadus.xml` starts from the real file of the `iris-classification` example (see
  `../pycharm-ide/README.md`: the options `knowledgeBaseAgentsConnectedPath`,
  `knowledgeBaseAgentsConnectedVersion`, `latexPdfSync`, `manuscriptRoot`, `onboardingCompiled`,
  `onboardingDismissed`, `onboardingPropagated`, `seededFromAppSettings`). Hand-added options:
  `compileAfterPropagate`, `doNotAskAboutInit`, `latexRootDocument`, `overleafAutoPullMinutes`,
  `overleafLastSyncedCommit`, `overleafRemoteUrl`, `paperTemplate` and `zoteroBibPath` (with an
  ampersand and spaces, to test entities). `manuscriptRoot` is the default `paper/` and is skipped.
- `.idea/acadus-runner.xml` is written by hand from the `AcadusRunnerSettings.State` class: the runner
  is `built-in`.

The extension must never change any file under `.idea/`; the suite compares the bytes before and after.
