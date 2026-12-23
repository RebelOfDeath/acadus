# Contribution fragments

Each area of the extension that needs entries in `package.json` adds a file `contributions/<area>.json` here (for example `pdf.json`, `views.json`, `forms.json`). A fragment has the shape of `contributes`: `commands`, `menus`, `views`, `customEditors`, `configuration`, `keybindings` and so on. Nobody edits `package.json` by hand.

`npm run generate -w packages/extension` merges the fragments, in file name order, after the contributions that the shell generates from `src/contributes/`. Arrays are concatenated and objects merge per key (`menus`, `views`). The command fails when a fragment repeats a command, view, view container, submenu, walkthrough, custom editor or setting id, or sets a scalar that is already set. `npm test` fails when `package.json` is out of date.

The shell already declares the commands of `tools/parity/actions.md` (see `src/contributes/commands.ts`), so a fragment usually adds menus and `when` clauses for them, and only declares commands that are new. Handlers are added in your area file `src/areas/<area>.ts` (see DEVELOPMENT.md).
