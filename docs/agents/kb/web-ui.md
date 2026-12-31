---
title: The web UI
order: 490
description: The local web interface of acadus-kb covering views, layers, adding papers, healing, promotion, Ask, and the JSON API.
section: Literature
---

The web UI is a local single-page app served by `acadus-kb serve web`. It reads and edits one knowledge base, and on an org server the same pages are served per hosted knowledge base.

```sh
acadus-kb serve web --open
```

The server prints `http://127.0.0.1:8421/?token=...`. Opening that URL once
sets a cookie for the browser; after that, `http://127.0.0.1:8421/` is
enough. A browser without the cookie gets a page that asks for the token,
which is `ACADUS_WEB_TOKEN` when set, or the one printed at start.

The UI is plain HTML, CSS, and JavaScript served from the Python package,
with no build step and no external requests: the three typefaces are
bundled. `/` or cmd-K opens search from anywhere, the number keys 1 to 9 jump
through the views, and the theme follows the system unless you pick light or
dark at the bottom of the rail.

## Views

| View | What it shows |
|---|---|
| Today | Counts, the reading queue, papers you are reading, challenges that moved, and what waits for you: proposals, papers without full text, candidates at the promotion threshold |
| Drop | A drop zone (the whole window accepts files) and a box for DOIs, arXiv ids, and URLs; the plan with its cost; possible duplicates; the stages as they run; past runs |
| Papers | Every paper, filtered by reading status and by text status (full, abstract-only, failed, pending, or all that need attention) |
| Paper | The card, claims with their quotes, "What's new here", concepts and challenges with evidence, related work both ways, your notes, the reading status, and for papers without full text the Source panel. A paper that arrived by contribution says who contributed it and when (concept and challenge pages too) |
| Concepts | The vocabulary as a tree with paper counts; the candidates at the threshold and what blocks each; the candidates below it |
| Concept | Definition, the synthesized state (established, contested, recent shifts), papers with their relation and quote, hierarchy, scoped challenges |
| Challenges | A board with one lane per status |
| Challenge | Status, statement, narrative, and the timeline of every paper's stance |
| Contradictions | Claim pairs side by side with both quotes, filterable by concept |
| Traverse | One column per hop: each click opens the neighbours of what you picked, grouped by relation, with the quote behind the edge |
| Ask | A question answered by Claude Code or by acadus-kb's own agent harness, over this knowledge base's read tools, streamed, with numbered citations and the tool trace |
| Review | Open proposals with their rationale, evidence, and patch; approve or reject with a note. A `map-concept` proposal shows the two entries side by side, and a `remap` proposal lists the entries to point the mapping at ([vocabulary.md](vocabulary.md)). A contribution (`contribute-paper`, `contribute-concept`) shows who sent it, the record, its claims with their quotes, the shared team notes, and whether its card is reused or must be paid for (with the estimate), and a concept whose parents are not here gets a picker for one ([teams.md](teams.md#contributing-and-reviewing-in-detail)). On the org server it also lists "My contributions": what you sent to this knowledge base and its status |

![A paper record](../../images/kb/paper.png)

## On a phone

Up to 820 px wide the same views have a phone layout, on the org server too. `phone.js` draws it after `app.js` or
`server.js` renders a page, and `phone.css` is loaded only at that width.

- The top bar has the name of the knowledge base or view, Back on a record, and search.
- The tabs at the bottom are Today, Papers, Concepts and Ask. Menu holds every other view, extension pages included, and on
  the org server the knowledge bases, tokens, ledger and admin pages. The number beside Menu counts open proposals.
- A section with `data-fold="open"` or `data-fold="closed"` folds under its heading. What you open or close is kept until
  the page is reloaded. Filters fold the same way, and the line beside their heading says what is applied.
- Tables become cards with the column name before each value. Traverse shows the last step only, with the relation and quote
  that led to it, and the path above it leads back.
- File paths and record ids are left out. Hover cards need a mouse.

`manifest.webmanifest` and the icons let a phone add the page to its home screen, where it opens without the browser's bars.
In Safari use Share, then Add to Home Screen. The app opens the page it was added from. Nothing works offline: there is no
service worker, and the server has to be reachable from the phone.

## Layers

A knowledge base that subscribes to upstreams ([federation.md](federation.md))
shows where each record comes from. The Papers view lists every subscription
with its source, when it was last pulled and how many papers it holds, and a
Pull button (and Pull all) that runs `acadus-kb pull` as a job; a mirror whose
access was lost carries a "access lost" tag with the date, and one whose last
pull failed says so. A Layer filter next to the reading and text filters
limits the list to `local` or one upstream (the default is all of them), and
its counts follow the papers shown from each layer. Each row has a badge for
its layer, and a paper that another layer holds as well says "also in hall" with
a link to that copy.

![The Papers view with subscriptions, a layer filter, badges, and "also in"](../../images/kb/federation-papers.png)

Search (`/`) badges each hit the same way. An upstream's paper opens at
`#/paper/<id>?layer=hall`, and every link inside that page (concepts,
challenges, related papers, claims) stays in the layer. The reading buttons mark
the paper in your own overlay, "Your notes" shows `overlay/notes/hall/<id>.md`,
and the team's own notes from the upstream are shown separately. "Copy into my
KB" first shows what the copy will do, whether the card can come from the
upstream and what a card made here would cost, then runs `acadus-kb copy`, and
opens the new paper. A paper this knowledge base already has shows "In my KB"
instead. The other views (Concepts, Challenges, Contradictions, Traverse, Today)
show this knowledge base; open an upstream's concept or challenge from one of
its papers to see it in its layer. Ask has a Layers choice: all, local, or one
upstream.

When you have [vocabulary mappings](vocabulary.md), a concept or challenge page
has a Mappings section: each mapping with the upstream's badge, its predicate in
words ("same as", "close to", "broader than", "narrower than", "related to"),
who made it and how, and a link to the other entry. An upstream's concept shows
the entries of yours that map to it. The Review view shows a proposed mapping
with both definitions, the shared papers, and the confidence.

![A concept page with its mappings to two upstreams](../../images/kb/vocabulary-mappings.png)

![An upstream's paper with the copy confirmation](../../images/kb/federation-paper.png)

![Search with layer badges](../../images/kb/federation-search.png)

## Adding papers

Drop PDFs or `.bib` files anywhere on the page, or paste ids. The plan step
shows how many papers, model calls, dollars, and minutes the run will take,
and lists every staged item that may already be in the knowledge base:

- **Same paper** (a matching id or file): the item's file and ids are added
  to the existing record; no new paper is made.
- **Likely duplicate** (a near-identical title with a shared author, at most
  a year apart): choose Skip, Attach to the existing paper, or Add as new.
  Skip is preselected. Attaching a PDF to a paper that has only its abstract
  gives that paper its full text.
- **Possible duplicate** (similar titles otherwise): shown for information;
  Add as new is preselected.

- **A card may already exist** (the paper cache has a card for another text
  of the same work, for example an arXiv v1 when you add v3, or a preprint when
  you add the journal version): the plan names the relation in words, shows the
  two titles, how alike the texts are, how many of the cached card's quotes
  your text will have to contain, who carded it and when, and what reusing
  it saves. Choose **Reuse this card**, **Card it fresh**, or **Different
  paper**. Without a choice, the paper waits for your decision in Review under
  `cache.near_hit = "ask"`, and nothing is paid for it. Similarity and quotes
  are checked once the text is fetched; the plan says so.

![A near hit on the Drop page](../../images/kb/near-hit-drop.png)

Run sync starts `acadus-kb add` with your choices and streams its stages
and model calls. When it finishes, each new paper's "What's new here"
headline is listed, with how many cards the cache supplied and how many
papers wait for your decision.

![Drop](../../images/kb/drop.png)

A paper that has text and no card yet shows its near hits on its page, above
the delta, with the same fields and the same three choices:

![The Source panel with a near hit](../../images/kb/near-hit-source.png)

In Review, a `reuse-card` proposal shows the same block, with Approve and
Reject:

![A reuse-card proposal in Review](../../images/kb/near-hit-review.png)

What each answer does, the fields, and the policies are in
[paper-cache.md](paper-cache.md#choosing-in-the-web-ui).

## Healing a paper

A paper whose text is `abstract-only` or `failed` has thin or no extracted
content. Its page opens with a Source panel that lists every source the text
ladder tried and why each failed, and offers four fixes:

- **Retry the ladder**, for a paper that failed while offline or before a
  source was configured.
- **Upload the PDF**, from your own access.
- **Set a DOI, arXiv id, or PDF URL**, then retry.
- **Paste the text**, for anything else.

Each fix runs `acadus-kb heal` for that paper alone: acquire, a fresh card,
resolve, link, and delta. The panel shows what a card is likely to cost
before you start (the median of the cards this knowledge base already
paid for). A source that belongs to another paper (the same PDF, text, or
id) stops the heal and files a dedupe proposal instead, since the two
records are the same paper. A `human_reviewed` paper is never changed.

The Papers view's "needs attention" filter lists every such paper, with a
Retry all button that runs `acadus-kb sync --retry-failed`.

![The Source panel](../../images/kb/source.png)

## Promotion

The Concepts view separates candidates at the threshold from those below
it. Each row at the threshold says what blocks it: a missing definition,
parent, statement, or registered scope concept; an open alias proposal; or,
for a challenge, that only addressing papers support it. Complete and
promote runs `acadus-kb promote` for that candidate; Complete all runs it for
every one. A challenge waiting for review links to its proposal.

![Candidates at the threshold](../../images/kb/concepts-pending.png)

## Ask

Ask answers a question from the knowledge base's read tools (`search`,
`get`, `neighbors`, `path`, `challenges`, `contradictions`, `timeline`,
`queue`, `sql`). Three engines can run it, chosen by `web.ask_engine`:

| `web.ask_engine` | What runs |
|---|---|
| `auto` (default) | `claude -p` when `provider.kind` is `claude-cli`, `codex exec` when it is `codex-cli`, and the harness for `anthropic-sdk` and `openai-compatible` |
| `claude-cli` | `claude -p` with this knowledge base's MCP server attached and only its read tools allowed. It needs its own Claude Code login (or `ANTHROPIC_API_KEY`), whatever `provider.kind` is. It uses `provider.model_synth` and `provider.effort`, as it always has |
| `codex-cli` | `codex exec` with the same MCP server and read tools, approved in advance so the run never waits for a prompt. It needs a Codex login and uses `provider.model_ask` at `provider.effort_ask`. Codex's code mode stays on for Ask, since current models call MCP tools through it; the shell tool stays off and the sandbox read-only. Codex shows each reply when it is complete, so text arrives a message at a time. The run stops after `web.ask_max_turns` tool calls or `web.ask_timeout_s` seconds; `web.ask_budget_usd` does not apply, since Codex reports no cost |
| `harness` | acadus-kb's own tool loop over the configured provider, with no CLI. It uses `provider.model_ask` (default `claude-opus-5-5`) at `provider.effort_ask` (`high`). It is an error with `provider.kind = "claude-cli"` or `"codex-cli"`, which have no chat API |

The harness gives the model the tool definitions, runs each tool call in
process (the same code the MCP server runs), and answers every call of a turn
before the next model call. A tool that fails, a tool name that does not
exist, and arguments that are not a JSON object come back to the model as an
error result, so it can correct itself. Text streams to the page as the model
writes it. The loop stops at `web.ask_max_turns` model turns (default 16),
at `web.ask_budget_usd` spent (default $1.00, checked after each turn), or at
`web.ask_timeout_s` seconds (default 600); a run that stops this way keeps
what the model had written and shows a note above the answer. The harness
needs `provider.model_ask` under `[pricing]` so it can price turns, and says
which key to add when it is missing. A gateway that serves Claude models on an Anthropic wire (Opus 5.5 for Ask) is
reached with `provider.kind = "anthropic-sdk"`; see
[getting-started.md](getting-started.md#running-without-claude-code).

Answers cite `[[paper#cN]]` ids, which render as numbered links to the claim
and its quote. Each exchange is saved under `.acadus-kb/asks/` and listed
under Earlier, whichever engine ran it; the footer of an answer names the
engine and model. Scope a question to a paper, concept, or challenge with the
"Ask about it" button on its page. `acadus-kb ask` runs the same engines from
a terminal ([cli.md](cli.md)).

## Extension views

A knowledge base that enables an extension ([architecture.md](architecture.md#extensions))
gets what the extension adds to the UI, and nothing else changes: with none
enabled the page, the rail, and every view are as described above.

- The extension's JSON routes are `/api/x/<name>/...` and its files
  `/x/<name>/<file>`. `serve web` mounts those of the extensions the KB enables
  when it starts, so a KB that enables nothing has exactly the core routes;
  an `extensions enable` made while it runs needs a restart before the
  extension's routes exist, and an extension disabled while it runs answers 404
  on the next request. For an extension's routes, JSON bodies of POST, PUT,
  PATCH, and DELETE are parsed as on the org server, and a handler that misses a
  field answers 400. Core routes answer as they always did: a handler that
  misses a field is a 500.
- The page loads each script the extension declares (`web_scripts`) after
  `api.js` and before `app.js`. A script calls `AcadusExt.register({name, nav,
  views})`: `nav` is `[{path, label}]` for entries that follow the core ones in
  the rail, and `views` maps a path to `render({path, rest, params})`, which
  returns HTML, or `{html, mount}` as a core view does. A view is at
  `#/x/<name>/<path>` (the empty path is the extension's front page; a key
  that is a prefix of the address, `memos` for `memos/a`, gets the rest in
  `rest`). `app.js` takes over the registrations the script queued before it
  loaded (the same `AcadusExt` object, now live), so the order of the scripts
  does not matter, and a `register` after the page rendered redraws the rail
  and, if the open page is the extension's, its view. Nav and views are
  checked at registration, labels are escaped, and a view that throws shows a
  small error box in its place; a broken extension never stops the rail or a
  core view.
- `AcadusExt.ui` gives a view the helpers the core views use (`api`, `esc`,
  `enc`, `sectionHead`, `link`, `toast`, `plural`, `trunc`, `human`, `fmtDate`,
  `ago`, `statusTag`, `can`, `$`, `$$`, and `reload` to render the page again,
  and the markdown, citation, and link helpers `md`, `inline`, `answerHtml`,
  `href`, `layerTag`, `quote`, `usd`, `paperShort`, `labelOf`, and `kindOf`).
  Read it inside `render`, not when the script loads. `api.x("<name>")` has
  `get(path, params)`, `post(path, body)`, and `put(path, body)` for the
  extension's own routes. A route that starts a model run answers `{id}`, and
  `api.run(api.x("<name>").post(...), onEvent)` reads its stream the way Ask
  does and returns a cancel function. The org server lets only the person who
  started the run read it. On the Python side a route function can call
  `env.start_run(request, kind, run)` to stream a run (`run(emit)` ends with an
  event that has `final: true`) and `env.wrote(request, message)` after a
  write, which the org server uses to commit the change.
- A script may also pass `proposals: {kind: render(p)}` to `register`. The
  Review page shows the returned HTML under the summary of an open proposal of
  that kind (an extension's kinds are prefixed with its name, so the core
  kinds render exactly as before), and a renderer that throws is skipped.
- A script that needs styles can add a `<link>` to a stylesheet of its package
  (`x/<name>/<file>.css`, served like the script) when it loads. The ideation
  page does.
- Ideation is the extension that ships with acadus-kb: its views, the Review
  summaries, and its JSON routes are described in
  [ideation.md](ideation.md#in-the-web-ui).
- `GET /api/overview` has an `extensions` list (`name`, `version`, `nav`) only
  when one is enabled.

## Security

- The server binds to 127.0.0.1 unless `--host` says otherwise. Bind to
  `0.0.0.0` only inside a container whose port is published on loopback.
- Every request needs the session token, as the `acadus_token_<port>` cookie
  or the `X-Acadus-Token` header, and a loopback `Host`, so another page open
  in the browser cannot drive the server. The cookie is named per port
  because browsers share cookies across the ports of one host; several
  knowledge bases served side by side keep their own sessions that way.
- Uploads accept only `.pdf` and `.bib` files up to 80 MB. They land in
  `inbox/` (Drop) or `.acadus-kb/uploads/` (heal). No request takes a
  filesystem path from the browser, except staged inbox files the server
  itself named.
- Writes run as `acadus-kb` subprocesses and take the same writer lock as
  the CLI.

For a server other people reach, put it behind a TLS reverse proxy; see
[deployment.md](deployment.md).

## On the org server

The org server ([server.md](server.md)) serves this UI for each hosted
knowledge base at `/kb/<slug>/`, behind its own sign-in. What changes:

- There is no access token: you sign in to the server (single sign-on, the
  proxy, or the token form) and the server checks your role on the
  knowledge base for every request. A knowledge base you cannot read answers
  "not found".
- The rail shows who is signed in, your role, a switcher to your other
  knowledge bases, and links to "My tokens" and, for admins, the admin
  pages. Controls your role cannot use are hidden; the server refuses them
  in any case.
- In a shared knowledge base, a paper shows **team notes** (its `## Notes`,
  edited by maintainers) and **my notes** (yours alone), each with an edit
  button. Reading status, Today's counts, the queue, and Ask history are
  yours.
- Add, heal, promote, and retry run as server jobs, one at a time per
  knowledge base; Drop shows "queued" while another job runs.
- Review lists your own contributions to the knowledge base ("My
  contributions") with their status, for contributors and up; maintainers
  approve or reject contributions there like any proposal.
- Ask runs on the server's provider and key, never `claude -p`; its history
  is kept per person on the server, not under `.acadus-kb/asks/`.
- Every request that changes something sends the CSRF token from
  `/api/me` as `X-CSRF-Token`.
- The footer shows the server's provider and model and the knowledge base's
  address, not a folder path.
- Hosted knowledge bases use the server's paper cache without any setting.
  Choosing on a near hit in a paper's Source panel needs the maintainer role
  (readers and contributors see the hit); choices on the Drop page need the
  contributor role. The rail links to the server's Ledger page
  ([server.md](server.md#ledger)).

## JSON API

All endpoints are under `/api`, return JSON, and need the token. On the org
server they are under `/kb/<slug>/api/`, each with a minimum role
([server.md](server.md#roles-per-route)), plus `PUT /kb/<slug>/api/notes/{id}`
and `PUT /kb/<slug>/api/team-notes/{id}` (`{text}`) for notes, and
`/kb/<slug>/api/contributions` and `/kb/<slug>/api/contribute` for
contributions ([server.md](server.md#contributions)).

| Method and path | Returns or does |
|---|---|
| `GET /api/overview` | Name, version, model, counts, recent runs, typical card cost; `extensions` when the KB enables any |
| `GET /api/nodes` | Every node id, kind, label, status, and year, for labels and hover cards |
| `GET /api/papers?status=&text=&sort=&layer=` | Papers, filtered by reading status and text status (`attention` for abstract-only and failed). With upstreams each row has a `layer` and possibly `also_in`, and `layer` (`local`, an upstream, `all`) limits the rows |
| `.../api/x/<name>/...`, `GET /x/<name>/<file>` | What an enabled extension declares ([Extension views](#extension-views)); absent for a KB that does not enable it |
| `GET /api/get/{id}?layer=` | A record, as `acadus-kb get` returns it; with an upstream's `layer`, that layer's record with your reading block and notes |
| `GET /api/neighbors/{id}?relation=&direction=&depth=&layer=` | Typed neighbours with evidence, in this knowledge base unless `layer` names an upstream |
| `GET /api/search?q=&kind=&limit=&layer=` | Search results; with upstreams, from every layer unless `layer` limits them |
| `GET /api/concepts?layer=` | The registry with paper counts, and every pending candidate with its blockers |
| `GET /api/challenges?status=&about=&layer=`, `GET /api/contradictions?about=&layer=`, `GET /api/timeline/{slug}?layer=`, `GET /api/queue?n=&layer=` | As the commands of the same names. The first three read this knowledge base unless `layer` is given; the queue reads every layer |
| `GET /api/upstreams` | Each subscription: source, whether and when it was pulled, its HEAD, paper and concept counts, whether access was lost |
| `POST /api/pull` | `{name}` (or `{}` for every upstream): start `acadus-kb pull`; returns a stream id |
| `POST /api/copy` | `{ref}` with `ref` as `upstream:paper_id`: start `acadus-kb copy` and return a stream id. With `{ref, plan: true}` it returns the plan at once: whether the card comes from the upstream, what a fresh card would cost, or that the paper is already here |
| `GET /api/source/{id}` | A paper's text status, its last acquire log, and the card cost estimate |
| `GET /api/near-hits/{id}` | The paper cache's near hits for a paper (each with the relation, versions, similarity, quote survival, who carded it, and the `reuse-card` proposal behind it, if any), and the paper's open `reuse-card` proposals. `hits` is empty when no cache is configured or `cache.near_hit` is `off` |
| `POST /api/near-hits/{id}` | `{key, choice}` with `choice` `reuse`, `fresh`, or `different`: files the `reuse-card` proposal if the sync has not, then approves (`reuse`) or rejects it |
| `GET /api/proposals` | Open and recently resolved proposals. An open contribution also has `contribution`: `contributor`, `kind`, `item`, `existing` (the paper or entry it would merge into), and for a paper `card` (`action`: `reuse`, `contributed`, `pay`, or `keep`, with `reason` and `estimate_usd`), `claims`, `concepts`, `challenges`, `model`, `has_pdf`, `team_notes`; for a concept `links` (each parent and its slug here, or null) |
| `POST /api/proposals/{id}/approve`, `.../reject` | Decide a proposal (`{note}`; `{choice: {target: SLUG}}` places a contributed concept or answers a `remap`) |
| `POST /api/mark` | `{paper_id, status, layer}`. In a shared knowledge base the status is the signed-in user's (`serve web --user EMAIL`); `/api/papers`, `/api/get/{id}`, `/api/queue`, and `/api/overview` then show that user's reading state |
| `POST /api/inbox` | Upload one file (multipart `file`) into `inbox/` |
| `POST /api/unstage` | Remove a staged inbox file (`{path}`) |
| `POST /api/plan` | `{items}`: the plan, its cost, possible duplicates, and `near_hits` (each with the `item` it belongs to and the `origin` a choice refers to) |
| `POST /api/jobs` | `{items, decisions}`: start `acadus-kb add`; returns a stream id. `decisions` maps a duplicate's origin to `skip`, `add`, or `attach:<paper id>`, and `near:<origin>` to `reuse`, `fresh`, or `different` |
| `POST /api/heal` | `{paper_id, action, value}` with action `retry`, `pdf`, `doi`, `arxiv`, `url`, or `text`; returns a stream id |
| `POST /api/heal-upload` | Upload a PDF for a heal (multipart `file`); returns its name for `action: pdf` |
| `POST /api/retry-failed` | Start `acadus-kb sync --retry-failed`; returns a stream id |
| `POST /api/promote` | `{kind, key}` for one candidate, or `{}` for all; returns a stream id |
| `POST /api/ask` | `{question, about, layer}`; `layer` is the selection the question's tool calls use by default. Returns a stream id |
| `GET /api/asks` | Saved questions and answers |
| `GET /api/stream/{id}` | Server-sent events for a job or a question, replayed from the start |
| `GET /healthz` | `ok`, without a token, for container health checks |
