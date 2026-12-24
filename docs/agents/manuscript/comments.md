---
title: Comments
order: 166
description: Comment threads on .tex files that are committed with the project, with the file format, how threads merge in Git, how a comment follows its text, links, authors and the agent tools.
section: Manuscript
---

People comment on the text of a manuscript and reply to each other in the editor. The threads are files of the project, so they travel with Git: you commit and push them with the paper. Acadus never commits or pushes them. `.acadus/comments/` is not ignored by the `.gitignore` that Initialize writes.

Two things to know before you write:

- **Names and deleted comments stay in the Git history.** A comment carries your Git user name. Deleting a comment hides it in the editor, and its text stays in the earlier file, which stays in the repository.
- **Co-authors who only use Overleaf do not see the comments.** The [Overleaf sync](overleaf-git-sync.md) leaves out `.acadus/`.

## In the editor

| Action | VS Code | JetBrains IDEs |
|---|---|---|
| Start a thread | Select text in a `.tex`, `.ltx` or `.tikz` file and use **Comment on Selection**, or the `+` in the gutter | Select text and use **Comment on Selection** in the editor menu or in Tools, Acadus |
| Read | At the text and in the Comments panel | The icon in the gutter, or the **Comments** tab of the Acadus tool window |
| Reply, resolve, reopen | In the thread | In the thread window |
| Edit or delete your own message | The pencil and bin on the message | **Edit** and **Delete** under the message |
| All threads | **Acadus: Show Comment Threads** | **Show Comment Threads**, or the tab |

## Files

Every event of a thread is a file of its own, written once and never changed:

```text
.acadus/comments/<thread id>/<UTC time>-<8 hex digits>.json
```

The thread id is the id of its first event.

```json
{
  "format": "acadus-comment/1",
  "id": "20261224T101500000Z-1a2b3c4d",
  "thread": "20261224T101500000Z-1a2b3c4d",
  "kind": "comment",
  "at": "2026-12-24T10:15:00.000Z",
  "author": { "name": "Ada Lovelace", "agent": false },
  "seen": [],
  "text": "By how much? See @run:train-2026-12-20T09-00-00-000.",
  "anchor": {
    "file": "paper/main.tex",
    "quote": "beats the baseline",
    "before": "Our model",
    "after": ". It is fast.",
    "occurrence": 1,
    "occurrences": 1
  }
}
```

| `kind` | Fields besides the common ones | Meaning |
|---|---|---|
| `comment` | `text`, `anchor` | The first message |
| `reply` | `text` | A further message |
| `edit` | `target`, `text` | A new text for the message `target` |
| `delete` | `target` | The message `target` is hidden |
| `resolve`, `reopen` | none | The thread is closed or opened |

`seen` names the latest events of the thread that the author had seen.

## Merging

Since no file is ever changed, two branches that both reply to a thread merge without a conflict. The state of a thread is computed from the set of files alone, sorted by time and then by id:

- A reply whose author had not seen a `resolve` reopens the thread.
- Of two edits of one message that did not see each other, the later one is shown, and the message is marked as edited on two branches. Both texts stay in the files.
- A deleted message stays deleted, also when another branch edited it.
- Between `resolve` and `reopen`, the latest one counts.

A file that cannot be read, has an unknown kind or a newer format is reported and left as it is. Acadus reads at most 5000 threads, 2000 files for each thread and 64 KiB for each file, and does not follow symbolic links. A message has at most 10,000 characters and the commented text at most 4000.

## How a comment follows its text

The anchor keeps the selected text, up to 48 characters before and after it, and which of the equal passages it was. Line breaks and runs of spaces count as one space, so rewrapping a paragraph or changing line ends changes nothing. The place is computed from the file as it is now, so it also follows a change made outside the editor.

When the text is gone, or several passages fit equally well, the thread is listed as **text removed** and stays readable. Acadus does not pick a place it is unsure of. If the text comes back, so does the mark.

## Links

| Written | Opens |
|---|---|
| `@run:<id>` | The log of a run |
| `@value:<id>`, `@figure:<id>` | A tracked value or figure of the manifest |
| `@paper:<id>` | A paper in the knowledge base |
| `@commit:<hash>` | The commit |
| `@file:<path>` or `@file:<path>:<line>` | A file of the project. Put the path in double quotes when it has spaces |
| `http://` or `https://` | The web page |

Only these become links. The rest of a comment is shown as typed, with no Markdown or HTML, and a file link cannot lead out of the project.

## Author

The author is the `user.name` of the project's Git configuration, else the user name of the operating system. No email address is stored. A message written through an agent tool is marked as from an agent and carries the same name.

You can edit and delete the messages under your own name. This is a convenience of the editor, not access control: anyone who can write to the repository can add or remove files.

## Agent tools

| Tool | Does |
|---|---|
| [`acadus_comments_list`](../ide/mcp-tools.md#acadus_comments_list) | Lists the open threads, or one thread |
| [`acadus_comments_start`](../ide/mcp-tools.md#acadus_comments_start) | Comments on a passage named by its words |
| [`acadus_comments_reply`](../ide/mcp-tools.md#acadus_comments_reply) | Replies to a thread |

An agent cannot resolve, reopen, edit or delete. The tools are served by both IDE plugins and by [`acadus mcp`](../integrations/headless-cli.md).
