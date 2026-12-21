# acadus-pane

A pane for the Claude desktop app that sits next to the chat and shows the state of an Acadus
project. It has seven tabs:

| Tab | What it shows | Buttons |
|---|---|---|
| Overview | Stale results grouped by producer, problems, next steps, whether the PDF is current, and what the last regeneration changed | Regenerate one producer or all, Compile PDF, Why?, Ask Claude to check the text |
| Results | Every result with its current value, stale ones first | |
| Runs | The last runs with their state and duration | Log |
| Citations | The `.bib` files and the result of the citation check | Check citations, Ask Claude to fix these |
| Overleaf | Whether the manuscript is linked, and files changed on both sides | Pull, Push, Ask Claude to review |
| Experiments | Each experiment's state and progress | Run, Cancel, Compare |
| Literature | The knowledge base, its papers and open proposals | Estimate sync, Sync with Claude, Ask the literature |

The pane runs the `acadus` command (`npm install -g @acadus-io/cli`) with `acadus tool <name> <json>`, so it
does the same as the agent tools. Until the package is on npm, run `npm link` in `vscode/packages/cli` of a
built checkout, or set the Acadus command below to `node /path/to/acadus.cjs`. After a regeneration the numbers
in the PDF follow by themselves; **Ask Claude to check the text** asks Claude to read the sentences around the
changed values. Buttons that need a review or cost money (resolving Overleaf conflicts,
syncing the knowledge base, fixing citations) put a request in the prompt box for you to send, and the
decision stays in the chat. The pane opens by itself when a session starts in an Acadus project; `/acadus`
opens it anywhere. It looks again after each turn, so it shows what Claude changed.

## Install

```
/plugin marketplace add RebelOfDeath/acadus
/plugin install acadus-pane@acadus
```

## Settings

| Setting | Default | Meaning |
|---|---|---|
| Acadus command | `acadus` | How to run the CLI, split on spaces, for example `node /path/to/acadus.cjs` |
| Project folder | the session's folder | The Acadus project to show |

## Development

`claude plugin validate claude/acadus-pane` checks the module, and `claude plugin test claude/acadus-pane`
runs `tests/pane.test.tsx` against a fake CLI.
