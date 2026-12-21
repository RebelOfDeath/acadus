# Security policy

## Reporting a vulnerability

Please report security problems privately, so a fix can be ready before the details are public.

1. Open the [Security tab](https://github.com/RebelOfDeath/acadus/security) of this repository.
2. Choose **Report a vulnerability** and describe the problem.

Include the package (acadus-kb, acadus-exp, the VS Code extension, the JetBrains plugin, the `acadus`
CLI or a Claude Code plugin), its version, and the steps to reproduce. Do not open a public issue
for a vulnerability.

You can expect an acknowledgement within a week. Acadus is maintained by one person, so a fix may
take longer, and the report will be kept up to date on what is planned.

## Supported versions

Fixes go into the latest release of each package. Older releases are not patched.

## What counts

Acadus runs commands on your behalf (experiment runs, agent jobs, builds of your manuscript) and
passes API keys to model providers. These are in scope:

- running code or commands that the user did not ask for
- leaking a key, token or file outside the project
- an agent or MCP tool reaching files outside the project folder
- weakening the approval steps that Acadus asks for (plans, merges, results, rewrites)
- the org server of acadus-kb: authentication, authorisation and tenant separation

Problems that need an attacker who already controls your machine or your project's files are
usually out of scope, since Acadus runs the project's own scripts.
