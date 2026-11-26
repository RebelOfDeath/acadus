# Changelog

All notable changes to the extension are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Repository scaffold: npm workspaces (`core`, `extension`, `webview-ui`, `test-fixtures`), TypeScript, esbuild, vitest, ESLint, Prettier.
- Minimal extension that activates in folders with `.acadus/manifest.yaml`, with the command `Acadus: Show Version` and an `Acadus` output channel.
- Guard tests: `packages/core` never imports `vscode`, only `packages/core/src/agents/claudecli/` builds a `claude` command line, and the activation events stay limited.
- Test helpers in `packages/core`: temporary project from a fixture folder, and a scripted fake CLI.
- CI on pull requests and `main`, and a release workflow that attaches the VSIX to a GitHub release.
