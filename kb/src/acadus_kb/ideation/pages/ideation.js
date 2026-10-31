// The ideation extension's page: ideas, one idea, sessions, and one session (the conversation), plus how the Review page shows an
// ideation proposal. Loaded by the page between api.js and app.js; everything it needs from the page comes through AcadusExt.ui,
// which exists only after app.js has run, so it is read inside the render functions. Every value from data goes through esc.
(() => {
  "use strict";
  const NAME = "ideation";
  const TYPES = ["question", "idea", "hypothesis", "assumption", "decision"];
  const STATUSES = ["draft", "active", "tested", "revised", "abandoned"];
  const ui = () => window.AcadusExt.ui;
  const X = () => ui().api.x(NAME);

  // The stylesheet is a file of this package, served beside this script; a relative address works at / and at /kb/<slug>/.
  if (!document.querySelector(`link[data-ext="${NAME}"]`)) {
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = `x/${NAME}/ideation.css`;
    l.dataset.ext = NAME;
    document.head.append(l);
  }

  const ideaHref = (id, layer) => `#/x/${NAME}/idea/${encodeURIComponent(id)}${layer && layer !== "local" ? `?layer=${encodeURIComponent(layer)}` : ""}`;
  const trajectoryHref = (id) => `#/x/${NAME}/idea/${encodeURIComponent(id)}/trajectory`;
  const resultHref = (id) => `#/x/${NAME}/result/${encodeURIComponent(id)}`;
  const sessionHref = (id, turn) => `#/x/${NAME}/session/${encodeURIComponent(id)}${turn ? `?turn=${encodeURIComponent(turn)}` : ""}`;
  const typeTag = (t) => `<span class="tag ix-type">${ui().esc(t)}</span>`;
  const stateTag = (s) => `<span class="tag st-${ui().esc(s)}">${ui().esc(s)}</span>`;
  const options = (list, current) => list.map((v) => `<option value="${ui().esc(v)}"${v === current ? " selected" : ""}>${ui().esc(v)}</option>`).join("");
  const turnsLabel = (turns = []) => (turns.length ? `turn${turns.length === 1 ? "" : "s"} ${turns.join(", ")}` : "");

  // A grounding target as a link to its record page in its layer (a claim opens its paper at the claim).
  function targetLink(e) {
    const { esc, href, kindOf, labelOf, paperShort, trunc } = ui();
    const kind = e.kind || e.target_kind || kindOf(e.target);
    const label = e.label ? trunc(e.label, 110)
      : kind === "claim" ? `${paperShort(e.target.split("#")[0])} #${e.target.split("#")[1]}` : trunc(labelOf(e.target), 110);
    if (e.kind === null) return `<span>${esc(e.target)}</span>`;
    if ((e.layer || "").includes("/")) return `<span>${esc(e.label ? trunc(e.label, 110) : e.target)}</span>`;    // a layer of an upstream's own upstream: not readable from here
    return `<a class="l" href="${href(e.target, kind, e.layer || "local")}" data-peek="${esc(e.target)}">${esc(label)}</a>`;
  }
  const layerMark = (layer) => (layer && layer !== "local" ? ui().layerTag(layer) : "");
  const relationTag = (r) => `<span class="tag ${r === "contests" ? "signal" : "ghost"}">${ui().esc(r)}</span>`;

  // The grounding of a suggestion or a proposal: each entry's target, relation, and the quote that backs it.
  function groundingList(entries = []) {
    const { esc, quote } = ui();
    return entries.map((e) => `<div class="g"><div class="row-meta">${layerMark(e.layer)}${relationTag(e.relation)}${targetLink(e)}</div>
      ${quote(e.evidence, e.location)}</div>`).join("");
  }

  // Run an action from a button: disable it while it runs, say what happened, and redraw the page.
  async function act(el, fn, done) {
    const { toast, reload } = ui();
    el.disabled = true;
    try {
      const out = await fn();
      const msg = typeof done === "function" ? done(out) : done;
      if (msg) toast(msg);
      reload();
    } catch (e) {
      el.disabled = false;
      toast(e.message);
    }
  }
  const listen = (root, handlers) => root.addEventListener("click", (e) => {
    const el = e.target.closest("[data-ix]");
    if (el && root.contains(el) && handlers[el.dataset.ix]) { e.preventDefault(); handlers[el.dataset.ix](el, e); }
  });

  // What a person may do here is decided by the server (`can`: {allowed, reason} per action); a control they may not use is
  // disabled with the reason as its tooltip.
  const may = (can, action) => !can || !can[action] || can[action].allowed !== false;
  const whyNot = (can, action) => (may(can, action) ? "" : can[action].reason || "");
  const lock = (can, action) => (may(can, action) ? "" : ` disabled title="${ui().esc(whyNot(can, action))}"`);
  const HOW = { created: "created it", accepted: "accepted it", edited: "edited it", contributed: "contributed it", spoke: "spoke in the conversation it came from" };
  const authorsSection = (authors = []) => {
    const { esc, sectionHead, plural, fmtDate } = ui();
    return `<section class="section ix-authors">${sectionHead("Authors", plural(authors.length, "author"), true)}
      ${authors.map((a) => `<div class="edge"><span class="rel">${esc(a.name || a.id)}</span>
        <span class="muted">${esc(HOW[a.how] || "author")}${a.since ? `, ${esc(fmtDate(a.since))}` : ""}</span></div>`).join("")}</section>`;
  };
  const CHANGE_LABELS = { statement: "statement", type: "type", title: "title", status: "status" };
  function changeLines(changes = {}) {
    const { esc } = ui();
    const out = Object.keys(CHANGE_LABELS).filter((k) => changes[k] !== undefined)
      .map((k) => `<div class="g"><span class="label">${CHANGE_LABELS[k]}</span> ${esc(changes[k])}</div>`);
    for (const l of changes.add_links || []) out.push(`<div class="g"><span class="label">add link</span> ${esc(l.relation)} <a href="${ideaHref(l.idea)}">${esc(l.idea)}</a></div>`);
    for (const l of changes.remove_links || []) out.push(`<div class="g"><span class="label">remove link</span> ${esc(l.relation || "any")} <a href="${ideaHref(l.idea)}">${esc(l.idea)}</a></div>`);
    return out.join("");
  }
  // Changes teammates proposed to this idea: an author or a maintainer accepts or drops each.
  const proposedSection = (list = []) => {
    const { esc, sectionHead, plural, fmtDate } = ui();
    if (!list.length) return "";
    return `<section class="section ix-proposed">${sectionHead("Proposed changes", plural(list.length, "proposal"))}
      ${list.map((c) => `<div class="ix-sugg" data-proposal="${esc(c.id)}">
        <div class="row-meta"><span class="tag ghost">by ${esc(c.created_by || "someone")}</span><span class="loc">${esc(fmtDate(c.created_at))}</span>
          ${c.stale ? `<span class="tag ix-warn">out of date</span>` : ""}</div>
        ${changeLines(c.patch.changes)}${c.rationale ? `<p class="st">${esc(c.rationale)}</p>` : ""}
        ${c.stale ? `<p class="loc">${esc((c.moved || []).join(", ") || "The idea")} changed since this was written, so accepting it makes it obsolete.</p>` : ""}
        <div class="ix-bar"><button class="btn small primary" data-ix="accept-change" data-id="${esc(c.id)}"${lock(c.can, "accept")}>Accept</button>
          <button class="btn small" data-ix="drop-change" data-id="${esc(c.id)}"${lock(c.can, "drop")}>Drop</button></div></div>`).join("")}</section>`;
  };
  const savedMessage = (r) => (r.status === "filed" ? r.note : r.version_moved ? `Saved as version ${r.idea.version}` : `Saved, the version stays ${r.idea.version}`);

  // Ideas -------------------------------------------------------------------------------------
  async function viewIdeas({ params }) {
    const { esc, plural, ago, can } = ui();
    const type = params.get("type"), status = params.get("status"), author = params.get("author"), stale = params.get("stale") === "1";
    const layer = params.get("layer");
    const all = (await X().get("/ideas")).ideas;
    const base = stale ? (await X().get("/ideas", { stale: true })).ideas : all;
    const layers = [...new Set(all.map((i) => i.layer || "local"))];     // a knowledge base with upstreams lists their ideas too
    const rows = base.filter((i) => (!type || i.type === type) && (!status || i.status === status) && (!author || i.authors.includes(author))
      && (!layer || (i.layer || "local") === layer));
    const q = (o) => {
      const p = new URLSearchParams({ ...(type ? { type } : {}), ...(status ? { status } : {}), ...(author ? { author } : {}), ...(layer ? { layer } : {}), ...(stale ? { stale: "1" } : {}), ...o });
      for (const [k, v] of [...p]) if (!v) p.delete(k);
      return `#/x/${NAME}/ideas${p.toString() ? `?${p}` : ""}`;
    };
    const opts = (label, key, cur, values, count) => `<div class="filters"><span class="label muted">${label}</span>
      <a class="opt" href="${q({ [key]: "" })}" aria-pressed="${!cur}">All <span class="mono">${all.length}</span></a>
      ${values.map((v) => `<a class="opt" href="${q({ [key]: v })}" aria-pressed="${cur === v}">${esc(v)} <span class="mono">${count(v)}</span></a>`).join("")}</div>`;
    const authors = [...new Set(all.flatMap((i) => i.authors))].sort();
    return {
      html: `<div id="ix-root">
        <div class="eyebrow"><b>Ideas</b><span>ideas/*.md</span><span>${plural(all.length, "idea")}</span></div>
        <h1 class="title">${stale ? "Ideas with stale grounding" : type || status ? `${esc(type || "")} ${esc(status || "")} ideas`.replace(/\s+/g, " ").trim().replace(/^./, (c) => c.toUpperCase()) : "Every idea"}</h1>
        ${can("contributor") ? `<div class="ix-bar"><button class="btn primary" data-ix="toggle-new">New idea</button>
          <a class="btn" href="#/x/${NAME}/sessions">Talk it through</a></div>
          <form class="ix-new" id="ix-new" hidden>
            <label class="field"><span class="label">Type</span><select name="type">${options(TYPES, "idea")}</select></label>
            <label class="field"><span class="label">Title</span><input type="text" name="title" required maxlength="300"></label>
            <label class="field"><span class="label">Statement</span><textarea name="statement" required></textarea></label>
            <div class="ix-bar"><button class="btn signal" type="submit">Create</button><span class="loc">it starts as a draft with no grounding</span></div>
          </form>` : ""}
        ${opts("Type", "type", type, TYPES, (v) => all.filter((i) => i.type === v).length)}
        ${opts("Status", "status", status, STATUSES, (v) => all.filter((i) => i.status === v).length)}
        ${authors.length > 1 ? opts("Author", "author", author, authors, (v) => all.filter((i) => i.authors.includes(v)).length) : ""}
        ${layers.length > 1 ? opts("Layer", "layer", layer, layers, (v) => all.filter((i) => (i.layer || "local") === v).length) : ""}
        <div class="filters"><span class="label muted">Grounding</span>
          <a class="opt" href="${q({ stale: "" })}" aria-pressed="${!stale}">Any</a>
          <a class="opt" href="${q({ stale: "1" })}" aria-pressed="${stale}">Stale only</a></div>
        <div class="ix-list">${rows.map((i) => `<div class="ix-row">
          <div>${typeTag(i.type)}</div>
          <div>${layerMark(i.layer)}<a class="t" href="${ideaHref(i.id, i.layer)}">${esc(i.title)}</a><div class="s">${esc(ui().trunc(i.statement, 200))}</div></div>
          <div class="row-meta">${stateTag(i.status)}<span class="ver">v${esc(i.version)}</span></div>
          <div>${i.accepted_grounding ? `<span class="tag ghost">${plural(i.accepted_grounding, "grounding entry", "grounding entries")}</span>`
            : `<span class="tag ix-warn">no grounding</span>`}${i.stale ? ` <span class="tag ix-warn">stale</span>` : ""}</div>
          <span class="when">${esc(ago(i.updated_at))}</span></div>`).join("")
          || `<p class="empty" style="padding:20px 0">${all.length ? "No ideas match these filters." : "No ideas yet. Write one down, or talk one through in a session."}</p>`}</div>
        ${all.length ? `<p class="loc" style="margin-top:14px">${plural(rows.length, "idea")} shown.</p>` : ""}
      </div>`,
      mount() {
        const root = document.getElementById("ix-root");
        listen(root, { "toggle-new": () => { const f = document.getElementById("ix-new"); f.hidden = !f.hidden; if (!f.hidden) f.elements.title.focus(); } });
        document.getElementById("ix-new")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const f = e.target, btn = f.querySelector("button[type=submit]");
          btn.disabled = true;
          try {
            const r = await X().post("/ideas", { type: f.elements.type.value, title: f.elements.title.value, statement: f.elements.statement.value });
            location.hash = ideaHref(r.idea.id);
          } catch (err) { btn.disabled = false; ui().toast(err.message); }
        });
      },
    };
  }

  // One idea -----------------------------------------------------------------------------------
  const groundingRow = (e, layers, can, perm) => {
    const { esc, fmtDate } = ui();
    const stale = e.state === "accepted" && e.stale;
    return `<tr class="${stale ? "stale" : e.state === "accepted" ? "" : "suggested"}">
      <td><div class="target">${layers ? ui().layerTag(e.layer) : ""}${targetLink(e)}<span class="tag ghost">${esc(e.kind || e.target_kind || "gone")}</span></div></td>
      <td>${relationTag(e.relation)}${e.state === "accepted" ? "" : ` <span class="tag ghost">suggested</span>`}</td>
      <td class="q">${ui().quote(e.evidence, e.location)}
        ${stale ? `<span class="why"><span class="tag ix-warn">stale</span> ${esc(e.reason || "")}</span>` : ""}
        ${e.verified === false ? `<span class="why"><span class="tag ghost">unverified</span> ${esc(e.reason || "")}</span>` : ""}</td>
      <td class="who">${e.accepted_by ? `${esc(e.accepted_by)}<br>${esc(fmtDate(e.accepted_at))}` : ""}</td>
      <td>${can ? `<button class="copy" data-ix="unground"${lock(perm, "unground")} data-target="${esc(e.target)}" data-layer="${esc(e.layer)}" data-relation="${esc(e.relation)}">remove</button>` : ""}</td></tr>`;
  };
  const notesBlock = (id, kind, text, editable, empty) => {
    const { esc, md, sectionHead } = ui();
    return `<section class="section notes-block" data-notes="team">
      ${sectionHead("Notes", `human-owned${editable ? ` <button class="link-arrow" data-action="edit-notes" data-kind="team">edit</button>` : ""}`, true)}
      <div class="notes-view">${text && text.trim() ? `<div class="notes">${md(text)}</div>` : `<p class="empty">${esc(empty)}</p>`}</div>
      ${editable ? `<div class="paste notes-edit" hidden><textarea rows="6" aria-label="Notes">${esc((text || "").trim())}</textarea>
        <button class="btn" data-ix="save-notes" data-kind="${esc(kind)}" data-id="${esc(id)}">Save</button></div>` : ""}</section>`;
  };
  // What runs showed about this idea (`get` lists them): the outcome, the statement, the version tested, how many runs, and an
  // orphaned mark with its reason when that version cannot be found now. Shown only when the idea has any.
  const resultsSection = (rec) => {
    const { esc, plural, sectionHead, fmtDate } = ui();
    const results = Array.isArray(rec.results) ? rec.results : [];
    if (!results.length) return "";
    const OUTCOME = { supports: "fill", contradicts: "signal", mixed: "ghost", inconclusive: "ghost" };
    return `<section class="section" id="ix-results">${sectionHead("Results", plural(results.length, "result"))}
      ${[...results].reverse().map((r) => `<div class="ix-ver"><span class="n">v${esc(r.version)}</span>
        <div class="st"><span class="tag ${OUTCOME[r.outcome] || "ghost"}">${esc(r.outcome)}</span> ${esc(r.statement)}
          ${r.orphaned ? `<div class="ix-note" style="margin-top:8px"><b>orphaned</b> ${esc(r.orphaned_reason || "the version tested cannot be found")}</div>` : ""}</div>
        <div class="by"><a href="${resultHref(r.id)}">${esc(r.id)}</a>, tested version ${esc(r.version)}, ${esc(plural(r.runs, "run"))}${r.created_at ? `, ${esc(fmtDate(r.created_at))}` : ""}</div></div>`).join("")}
    </section>`;
  };

  async function viewIdea({ rest, params }) {
    if (/\/trajectory$/.test(rest)) return viewTrajectory({ rest: rest.replace(/\/trajectory$/, "") });
    const { esc, enc, can, fmtDate, ago, sectionHead, plural } = ui();
    const id = decodeURIComponent(rest);
    const layer = params?.get("layer") || null;            // an idea of an upstream is read here and never edited
    const rec = await X().get(`/ideas/${enc(id)}`, layer ? { layer } : {});
    const fm = rec.frontmatter, cur = rec.current, write = can("contributor") && !layer, perm = rec.can || {};
    const direct = may(perm, "edit");                  // an author or a maintainer edits; anyone else proposes
    const upstreams = write && may(perm, "contribute") ? ((await ui().api.upstreams().catch(() => null))?.upstreams || []) : [];
    const derived = (rec.links || []).filter((l) => l.relation === "derived-from");
    const grounding = [...rec.grounding, ...rec.suggested_grounding];
    const layers = grounding.some((e) => e.layer !== "local");     // layer badges once any entry comes from an upstream
    return {
      html: `<div id="ix-root" data-id="${esc(id)}" data-version="${esc(cur.version)}" data-type="${esc(cur.type)}">
        <header class="record-head ix-head">
          <div class="eyebrow"><b>${esc(cur.type)}</b><button class="copy" data-action="copy" data-text="${esc(id)}">${esc(id)}</button>
            <span>version ${esc(cur.version)}</span><span>by ${esc(cur.by)} ${esc(fmtDate(cur.at))}</span><span>updated ${esc(ago(fm.updated_at))}</span></div>
          <h1 class="title wide">${esc(fm.title)}</h1>
          <div class="row-meta">${layerMark(layer)}${typeTag(cur.type)}${stateTag(fm.status)}
            ${fm.contributed_by ? `<span class="tag ghost">contributed by ${esc(fm.contributed_by)}</span>` : ""}
            ${derived.map((l) => `<span class="tag ghost">derived from ${layerMark(l.layer)}<a href="${ideaHref(l.idea, l.layer)}">${esc(l.title || l.idea)}</a>${l.version ? ` v${esc(l.version)}` : ""}</span>`).join("")}</div>
          <div class="actions"><a class="btn" href="#/x/${NAME}/ideas">All ideas</a>${layer ? "" : `<a class="btn" href="${trajectoryHref(id)}" data-ix-trajectory>Trajectory</a>`}
            ${write ? `<button class="btn" data-ix="toggle-edit"${direct ? "" : ` title="${esc(whyNot(perm, "edit"))}"`}>${direct ? "Edit" : "Propose a change"}</button><button class="btn" data-ix="fork">Fork</button>` : ""}
            ${upstreams.length ? `<button class="btn" data-ix="toggle-contribute">Contribute</button>` : ""}</div>
          ${upstreams.length ? `<div class="ix-edit" id="ix-contribute" hidden>
            <label class="field"><span class="label">Send to</span><select name="to">${options(upstreams.map((u) => u.name), upstreams[0].name)}</select></label>
            <p class="loc">The type, title, statement, earlier versions, authors, and grounding on that knowledge base's own records are sent. Sessions, notes, and turn text never are.</p>
            <div class="ix-bar"><button class="btn small" data-ix="contribute-plan">Show what would be sent</button>
              <button class="btn primary small" data-ix="contribute-send">Send</button></div>
            <div id="ix-contribute-plan"></div></div>` : ""}
        </header>
        <div class="two">
          <div>
            <div class="prose-block"><h3>Statement, version ${esc(cur.version)}</h3><p class="ix-statement">${esc(cur.statement)}</p></div>
            ${write ? `<form class="ix-edit" id="ix-edit" hidden>
              <label class="field"><span class="label">Type</span><select name="type">${options(TYPES, cur.type)}</select></label>
              <label class="field"><span class="label">Title</span><input type="text" name="title" value="${esc(fm.title)}" maxlength="300"></label>
              <label class="field"><span class="label">Statement</span><textarea name="statement" rows="5">${esc(cur.statement)}</textarea></label>
              <div class="ix-note" id="ix-newversion" hidden>Changing the statement or the type makes version ${esc(cur.version + 1)}. Version ${esc(cur.version)} stays in the history below.</div>
              <div class="ix-bar"><button class="btn primary small" type="submit">${direct ? "Save" : "Propose this change"}</button><button class="btn small" type="button" data-ix="toggle-edit">Cancel</button>
                <span class="loc">a new title alone keeps version ${esc(cur.version)}</span></div></form>` : ""}
            <div class="ix-status"><span class="label">Status</span>
              ${write ? `<span class="seg">${STATUSES.map((s) => `<button data-ix="status" data-value="${s}" aria-pressed="${fm.status === s}"${direct ? "" : ` title="${esc(whyNot(perm, "status"))}"`}>${s}</button>`).join("")}</span>` : stateTag(fm.status)}</div>
            <section class="section ix-g">${sectionHead("Grounding", rec.grounding.length ? plural(rec.grounding.length, "entry", "entries") : "")}
              ${rec.note ? `<p class="empty">${esc(rec.note)}</p>` : ""}
              ${grounding.length ? `<table class="table"><thead><tr><th>Target</th><th>Relation</th><th>Evidence</th><th>Accepted</th><th></th></tr></thead>
                <tbody>${grounding.map((e) => groundingRow(e, layers, write && e.state === "accepted", perm)).join("")}</tbody></table>` : ""}
              ${rec.note ? `<p class="loc" style="margin-top:12px">Add grounding with <code>acadus-kb ideation ground</code>, or let a conversation suggest it.</p>` : ""}
            </section>
            ${proposedSection(rec.proposed_changes)}
            ${resultsSection(rec)}
            <section class="section">${sectionHead("Versions", plural(rec.versions.length + 1, "version"), true)}
              <div class="ix-ver now"><span class="n">${esc(cur.version)}</span><div class="st">${esc(cur.statement)}</div>
                <div class="by">current, ${esc(cur.type)}, ${esc(cur.by)}, ${esc(fmtDate(cur.at))}</div></div>
              ${[...rec.versions].reverse().map((v) => `<div class="ix-ver"><span class="n">${esc(v.version)}</span><div class="st">${esc(v.statement)}</div>
                <div class="by">${esc(v.type)}, ${esc(v.by)}, ${esc(fmtDate(v.at))}</div></div>`).join("")}
            </section>
          </div>
          <aside class="side">
            <section class="section">${sectionHead("Links", plural((rec.links || []).length, "link"), true)}
              ${(rec.links || []).map((l) => `<div class="edge"><span class="rel">${esc(ui().human(l.relation))}${l.version ? `, version ${esc(l.version)}` : ""}</span>
                ${l.missing ? `<span class="muted">${esc(l.idea)}</span> <span class="tag ix-warn">missing</span>`
                  : `<a class="l" href="${ideaHref(l.idea, l.layer)}">${layerMark(l.layer)}${esc(l.title)}</a> ${stateTag(l.status)}`}</div>`).join("") || `<p class="empty">No links.</p>`}
            </section>
            ${authorsSection(fm.authors)}
            <section class="section ix-src">${sectionHead("Came from", "", true)}
              ${(fm.sources || []).map((s) => {
                if (layer) return `<div class="edge"><span class="rel">${esc(turnsLabel(s.turns) || "session")}</span><span class="muted">a conversation in ${esc(layer)}</span></div>`;
                const title = rec.source_sessions[s.session];
                return `<div class="edge"><span class="rel">${esc(turnsLabel(s.turns) || "session")}</span>
                  ${title === null ? `<span class="muted">${esc(s.session)}</span> <span class="tag ix-warn">missing</span>`
                    : `<a class="l" href="${sessionHref(s.session)}">${esc(title)}</a>`}
                  <div class="ev">${(s.turns || []).map((n) => `<a href="${sessionHref(s.session, n)}">turn ${esc(n)}</a>`).join(", ")}</div></div>`;
              }).join("") || `<p class="empty">Written down directly, not drawn from a conversation.</p>`}
            </section>
            ${notesBlock(id, "idea", rec.sections.Notes, write && may(perm, "notes"), "No notes yet.")}
          </aside>
        </div></div>`,
      mount() {
        const root = document.getElementById("ix-root");
        const form = document.getElementById("ix-edit");
        const moves = () => form.elements.statement.value.trim() !== cur.statement.trim() || form.elements.type.value !== cur.type;
        form?.addEventListener("input", () => { document.getElementById("ix-newversion").hidden = !moves(); });
        form?.addEventListener("submit", (e) => {
          e.preventDefault();
          const body = {};
          if (form.elements.statement.value.trim() !== cur.statement.trim()) body.statement = form.elements.statement.value;
          if (form.elements.type.value !== cur.type) body.type = form.elements.type.value;
          if (form.elements.title.value !== fm.title) body.title = form.elements.title.value;
          if (!Object.keys(body).length) return ui().toast("Nothing changed");
          act(form.querySelector("button[type=submit]"), () => X().put(`/ideas/${enc(id)}`, body),
            savedMessage);
        });
        listen(root, {
          "toggle-edit": () => { form.hidden = !form.hidden; if (!form.hidden) form.elements.statement.focus(); },
          status: (el) => act(el, () => X().put(`/ideas/${enc(id)}/status`, { status: el.dataset.value }),
            (r) => (r.status === "filed" ? r.note : `Status is now ${el.dataset.value}`)),
          "accept-change": (el) => act(el, () => X().post(`/suggestions/${enc(el.dataset.id)}/accept`, {}), acceptedMessage),
          "drop-change": (el) => act(el, () => X().post(`/suggestions/${enc(el.dataset.id)}/drop`, {}), "Dropped"),
          "toggle-contribute": () => { const f = document.getElementById("ix-contribute"); f.hidden = !f.hidden; },
          "contribute-plan": async (el) => {
            const to = document.querySelector("#ix-contribute select[name=to]").value, out = document.getElementById("ix-contribute-plan");
            el.disabled = true;
            try {
              const { plan } = await X().post(`/ideas/${enc(id)}/contribute`, { to, plan: true });
              out.innerHTML = `<p class="loc">${esc(plan.contributor)} would send this to ${esc(to)}${plan.grounding_sent != null ? `, with ${esc(plan.grounding_sent)} grounding ${plan.grounding_sent === 1 ? "entry" : "entries"}` : ""}.</p>
                ${(plan.left_out || []).map((e) => `<div class="ix-note"><b>left out</b> ${esc(e.target)} (${esc(e.layer)}): ${esc(e.reason)}</div>`).join("")}
                <pre>${esc(JSON.stringify(plan.payload, null, 2))}</pre>`;
            } catch (e) { ui().toast(e.message); }
            el.disabled = false;
          },
          "contribute-send": (el) => act(el, () => X().post(`/ideas/${enc(id)}/contribute`, { to: document.querySelector("#ix-contribute select[name=to]").value }),
            (r) => (r.status === "no-op" ? (r.reason || "Nothing was sent") : r.proposal ? `Sent for review as ${r.proposal}` : "Sent; it is filed when the running job ends")),
          fork: (el) => act(el, async () => { const r = await X().post(`/ideas/${enc(id)}/fork`, {}); location.hash = ideaHref(r.idea.id); return r; }, "Forked, with no grounding"),
          unground: (el) => confirm("Remove this grounding entry?") && act(el, () => X().post(`/ideas/${enc(id)}/unground`,
            { target: el.dataset.target, layer: el.dataset.layer, relation: el.dataset.relation }), "Grounding removed"),
          "save-notes": (el) => act(el, () => X().put(`/ideas/${enc(id)}/notes`, { text: el.closest(".notes-block").querySelector("textarea").value }), "Notes saved"),
        });
      },
    };
  }

  // The trajectory of an idea: what it grew from and what became of it, newest last, one line per event, every id a link. It reads
  // `/ideas/<id>/trajectory`, which is the same list `acadus-kb ideation trajectory` prints.
  const OUTCOME_TAG = { supports: "fill", contradicts: "signal", mixed: "ghost", inconclusive: "ghost" };
  function trajectoryEvent(e) {
    const { esc, fmtDate, trunc, plural } = ui();
    const when = `<span class="when">${esc(fmtDate(e.at))}</span>`;
    const head = (kind, body) => `<div class="ix-ev ix-ev-${esc(e.kind)}">${when}<span class="tag ghost">${esc(kind)}</span><div class="ix-ev-body">${body}</div></div>`;
    if (e.kind === "version") return head(`version ${e.version}`, `${typeTag(e.type)} <span class="st">${esc(trunc(e.statement, 400))}</span> <span class="by">by ${esc(e.by)}</span>`);
    if (e.kind === "grounding") return head("grounding", `${relationTag(e.relation)} ${layerMark(e.layer)}${targetLink({ target: e.target, layer: e.layer, label: null })}
      <div class="ev">${ui().quote(e.evidence, null)}</div>${e.by ? `<span class="by">accepted by ${esc(e.by)}</span>` : ""}`);
    if (e.kind === "session") {
      if (e.missing) return head("conversation", `<span class="muted">${esc(e.session)}</span> <span class="tag ix-warn">missing</span>`);
      return head("conversation", `<a class="l" href="${sessionHref(e.session)}">${esc(e.title)}</a>
        <span class="by">${(e.turns || []).map((t) => `<a href="${sessionHref(e.session, t.n)}">turn ${esc(t.n)}</a> (${esc(t.speaker)})`).join(", ") || "no turns cited"}</span>${e.seed_source ? ` <span class="by">seeded from ${esc(e.seed_source)}</span>` : ""}`);
    }
    if (e.kind === "related-idea") return head(e.direction === "ancestor" ? "derived from" : "led to",
      e.missing ? `<span class="muted">${esc(e.idea)}</span> <span class="tag ix-warn">missing</span>`
        : `${layerMark(e.layer)}<a class="l" href="${ideaHref(e.idea, e.layer)}">${esc(e.title)}</a> ${stateTag(e.status)}
          <span class="by">${esc((e.relations || []).join(", "))}${e.version ? `, version ${esc(e.version)}` : ""}</span>`);
    if (e.kind === "code") return head("code", `<span class="l">${esc(e.implementation)}</span> <span class="by">plan ${esc(e.plan)}, ${esc(e.idea_ref)}</span>
      <div class="by">commits <code>${esc(String(e.base_commit).slice(0, 12))}..${esc(String(e.head_commit).slice(0, 12))}</code>, ${esc(plural(e.run_count, "run"))} in
        ${(e.results || []).map((id) => `<a href="${resultHref(id)}">${esc(id)}</a>`).join(", ")}</div>`);
    if (e.kind === "result") return head("result", `<span class="tag ${OUTCOME_TAG[e.outcome] || "ghost"}">${esc(e.outcome)}</span>
      <a class="l" href="${resultHref(e.result)}">${esc(trunc(e.statement, 300))}</a> <span class="by">tested version ${esc(e.version)}</span>
      ${e.orphaned ? `<span class="tag ix-warn">orphaned</span>` : ""}
      ${e.experiment ? `<div class="by">experiment ${esc(e.experiment.id)}, ${esc(plural(e.experiment.configurations, "configuration"))}${(e.experiment.metrics || []).length ? `, metrics ${esc(e.experiment.metrics.join(", "))}` : ""}</div>` : ""}
      <div class="by">${(e.runs || []).map((r) => `${esc(r.ref)}${r.failed ? ` <span class="tag ix-warn">failed</span>` : ""}${r.dirty ? ` <span class="tag ghost">dirty</span>` : ""}${r.reproducible ? "" : ` <span class="tag ghost">not reproducible</span>`}${r.implementation ? ` <span class="tag ghost">${esc(r.implementation.id)}</span>` : ""}`).join("; ")}</div>`);
    if (e.kind === "status") return head("status", `${stateTag(e.status)} proposed${e.previous ? `, from ${esc(e.previous)}` : ""}: <b>${esc(e.outcome || "open")}</b>
      <span class="by">${esc(e.proposal)}${e.proposed_by ? `, by ${esc(e.proposed_by)}` : ""}</span>${e.note ? `<div class="by">${esc(e.note)}</div>` : ""}`);
    return head(esc(e.kind), "");
  }
  async function viewTrajectory({ rest }) {
    const { esc, enc, plural, sectionHead } = ui();
    const id = decodeURIComponent(rest);
    const t = await X().get(`/ideas/${enc(id)}/trajectory`);
    return {
      html: `<div id="ix-root" data-id="${esc(id)}"><header class="record-head ix-head">
        <div class="eyebrow"><b>Trajectory</b><span>${esc(t.idea.id)}</span><span>version ${esc(t.idea.version)}</span></div>
        <h1 class="title wide">${esc(t.idea.title)}</h1>
        <div class="row-meta">${stateTag(t.idea.status)}</div>
        <div class="actions"><a class="btn" href="${ideaHref(id)}">Back to the idea</a><a class="btn" href="#/x/${NAME}/ideas">All ideas</a></div></header>
        <section class="section">${sectionHead("Events", plural(t.total, "event"))}
          ${t.note ? `<p class="ix-note">${esc(t.note)}</p>` : ""}
          ${t.events.length ? t.events.map(trajectoryEvent).join("") : `<p class="empty">Nothing has happened to this idea yet.</p>`}</section></div>`,
    };
  }

  // The acadus-run/2 fields of a run (experiment, environment, target, params, seed) on one line; nothing for a run without them.
  const runDetails = (run) => {
    const { esc } = ui();
    const parts = [run.experiment_id && `experiment ${esc(run.experiment_id)}`,
      run.implementation && `implementation ${esc(run.implementation.id)} (plan ${esc(run.implementation.plan)}, ${esc(run.implementation.idea)}, ${esc(run.implementation.base_commit.slice(0, 12))}..${esc(run.implementation.head_commit.slice(0, 12))})`,
      run.environment_identity && `environment ${esc(run.environment_identity.kind)} ${esc(run.environment_identity.identity)}`,
      run.target && `target ${esc(run.target.name || "")}`, run.params && `params ${esc(JSON.stringify(run.params))}`,
      run.seed != null && `seed ${esc(run.seed)}`].filter(Boolean);
    return parts.length ? `<div class="by">${parts.join("; ")}</div>` : "";
  };

  // The aggregate of an experiment: a row per configuration and metric (the first 40; the record has the rest).
  const experimentSection = (exp) => {
    const { esc, plural, sectionHead } = ui();
    if (!exp) return "";
    const agg = exp.aggregate;
    const num = (x) => (x == null ? "" : esc(String(Number(Number(x).toPrecision(6)))));
    const rows = agg ? agg.configurations.flatMap((c) => Object.entries(c.metrics).map(([m, v]) =>
      `<tr><td>${esc(c.key)}</td><td>${esc(m)}</td><td>${esc(v.n)}</td><td>${num(v.mean)}</td><td>${num(v.std)}</td><td>${num(v.min)}</td><td>${num(v.max)}</td></tr>`)) : [];
    return `<section class="section">${sectionHead("Experiment", esc(exp.id))}
      ${agg ? `<p class="by">Aggregate over ${esc(plural(agg.configurations.reduce((n, c) => n + c.run_ids.length, 0), "run"))} in ${esc(plural(agg.configurations.length, "configuration"))}.</p>
      <table class="ix-agg"><thead><tr><th>Configuration</th><th>Metric</th><th>n</th><th>Mean</th><th>Std</th><th>Min</th><th>Max</th></tr></thead>
        <tbody>${rows.slice(0, 40).join("")}</tbody></table>${rows.length > 40 ? `<p class="by">${esc(rows.length - 40)} more rows are in the record.</p>` : ""}`
      : `<p class="empty">No aggregate was recorded.</p>`}</section>`;
  };

  // One result: the statement, the outcome, the idea version it tested, and each run with its reproducibility note.
  async function viewResult({ rest }) {
    const { esc, enc, plural, sectionHead, fmtDate, trunc } = ui();
    const id = decodeURIComponent(rest);
    const r = await X().get(`/results/${enc(id)}`);
    const idea = r.idea;
    return {
      html: `<div id="ix-root" data-id="${esc(id)}"><header class="record-head ix-head">
        <div class="eyebrow"><b>Result</b><button class="copy" data-action="copy" data-text="${esc(id)}">${esc(id)}</button>
          ${r.frontmatter.created_at ? `<span>${esc(fmtDate(r.frontmatter.created_at))}</span>` : ""}</div>
        <h1 class="title wide">${esc(trunc(r.statement, 300))}</h1>
        <div class="row-meta"><span class="tag ${OUTCOME_TAG[r.outcome] || "ghost"}">${esc(r.outcome)}</span>
          <span class="tag ghost">tested version ${esc(r.tests.split("@")[1])}</span>${r.orphaned ? `<span class="tag ix-warn">orphaned</span>` : ""}</div>
        <div class="actions">${idea ? `<a class="btn" href="${ideaHref(idea.id)}">The idea</a><a class="btn" href="${trajectoryHref(idea.id)}">Its trajectory</a>` : ""}<a class="btn" href="#/x/${NAME}/ideas">All ideas</a></div></header>
        ${r.note ? `<p class="ix-note">${esc(r.note)}</p>` : ""}
        <section class="section">${sectionHead("The idea tested", "")}
          ${idea ? `<div class="edge"><a class="l" href="${ideaHref(idea.id)}">${esc(idea.title)}</a> ${stateTag(idea.status)}
            <span class="by">now at version ${esc(idea.current_version)}</span>
            ${idea.statement_tested ? `<div class="ix-ver"><span class="n">v${esc(r.tests.split("@")[1])}</span><div class="st">${esc(idea.statement_tested)}</div></div>` : ""}</div>`
            : `<p class="empty"><code>${esc(r.tests)}</code> is not in this knowledge base.</p>`}</section>
        <section class="section">${sectionHead("Runs", plural(r.runs.length, "run"))}
          ${r.runs.map((run) => { const n = run.reproducibility || {}; return `<div class="ix-run edge">
            <div class="row-meta"><b>${esc(run.ref)}</b>${n.failed ? `<span class="tag ix-warn">failed</span>` : ""}${n.dirty ? `<span class="tag ghost">dirty</span>` : ""}
              <span class="tag ${n.reproducible ? "fill" : "ghost"}">${n.reproducible ? "reproducible" : "not reproducible"}</span></div>
            <p class="loc">${esc(n.note || "")}</p>
            <div class="by">${[run.script && `script ${esc(run.script)}`, run.exit_code != null && `exit code ${esc(run.exit_code)}`, run.at && esc(fmtDate(run.at)),
              run.duration_ms != null && `${esc(Math.round(run.duration_ms / 1000))} s`, n.commit && `commit ${esc(String(n.commit).slice(0, 12))}`].filter(Boolean).join(", ")}</div>
            ${runDetails(run)}</div>`; }).join("")
            || `<p class="empty">No runs.</p>`}</section>${experimentSection(r.experiment)}</div>`,
    };
  }

  // Sessions ------------------------------------------------------------------------------------
  async function viewSessions() {
    const { esc, plural, ago, can } = ui();
    const { sessions } = await X().get("/sessions");
    return {
      html: `<div id="ix-root">
        <div class="eyebrow"><b>Sessions</b><span>sessions/*.md</span><span>${plural(sessions.length, "session")}</span></div>
        <h1 class="title">Conversations</h1>
        <p class="lede">Talk a question or an idea through. The assistant answers from the knowledge base, and what you state comes back as suggestions you accept or drop.</p>
        ${can("contributor") ? `<form class="ix-new" id="ix-new" style="max-width:640px">
          <label class="field"><span class="label">Title</span><input type="text" name="title" placeholder="Review latency" maxlength="300"></label>
          <div class="ix-bar"><button class="btn signal" type="submit">Start a session</button>${(window.AcadusIdeation || {}).sessionsLink?.() || ""}</div></form>` : ""}
        <div class="ix-list">${sessions.map((s) => `<div class="ix-row srow">
          <div><a class="t" href="${sessionHref(s.id)}">${esc(s.title)}</a><div class="s">${esc(s.participants.join(", "))}</div></div>
          <span class="tag ghost">${esc(s.kind)}</span><span class="ver">${plural(s.turns, "turn")}</span>
          <span class="loc">${plural(s.suggested, "suggestion")}</span><span class="when">${esc(ago(s.created_at))}</span></div>`).join("")
          || `<p class="empty" style="padding:20px 0">No sessions yet.</p>`}</div></div>`,
      mount() {
        document.getElementById("ix-new")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const btn = e.target.querySelector("button[type=submit]");
          btn.disabled = true;
          try { location.hash = sessionHref((await X().post("/sessions", { title: e.target.elements.title.value })).session); }
          catch (err) { btn.disabled = false; ui().toast(err.message); }
        });
      },
    };
  }

  // One session: the conversation ---------------------------------------------------------------
  const droppedHtml = (record) => {
    const { esc } = ui();
    if (!record) return "";
    const lines = (record.dropped || []).map((d) => d.what === "grounding"
      ? `<li>Grounding on <code>${esc(d.target)}</code> for "${esc(d.label)}" was dropped: ${esc(d.reason)}</li>`
      : `<li>"${esc(d.label)}" was not filed: ${esc(d.reason)}</li>`);
    if (!lines.length) return "";
    return `<div class="ix-drops"><span class="label">What was not filed, and why</span><ul>${lines.join("")}</ul></div>`;
  };
  function suggestionHtml(s, write, lost = []) {
    const { esc } = ui();
    const p = s.patch || {};
    const state = { open: "", accepted: `<span class="tag fill">accepted</span>`, dropped: `<span class="tag ghost">dropped</span>`,
      obsolete: `<span class="tag ghost">obsolete</span>`, missing: `<span class="tag ghost">gone</span>` }[s.status] ?? `<span class="tag ghost">${esc(s.status)}</span>`;
    if (!s.patch) return `<div class="ix-sugg done"><div class="row-meta">${state}<span class="loc">${esc(s.proposal)}</span></div></div>`;
    const open = s.status === "open";
    return `<div class="ix-sugg${open ? "" : " done"}" data-proposal="${esc(s.proposal)}">
      <div class="row-meta">${typeTag(p.type)}${state}${s.idea ? `<a class="tag ghost" href="${ideaHref(s.idea)}">${esc(s.idea)}</a>` : ""}
        ${s.decision?.note ? `<span class="loc">${esc(s.decision.note)}</span>` : ""}</div>
      <div class="t">${esc(p.title)}</div><p class="st">${esc(p.statement)}</p>
      ${(p.grounding || []).length ? groundingList(p.grounding) : `<div class="g"><span class="muted">No grounding yet.</span></div>`}
      ${lost.map((d) => `<div class="g"><span class="tag ix-warn">dropped</span> Grounding dropped: ${esc(d.reason)} <code>${esc(d.target)}</code></div>`).join("")}
      ${open && write && !may(s.can, "accept") && !may(s.can, "drop") ? `<p class="loc">${esc(whyNot(s.can, "accept"))}</p>` : ""}
      ${open && write && (may(s.can, "accept") || may(s.can, "drop")) ? `<div class="ix-bar"><button class="btn small primary" data-ix="accept" data-id="${esc(s.proposal)}"${lock(s.can, "accept")}>Accept</button>
        <button class="btn small" data-ix="edit-accept" data-id="${esc(s.proposal)}"${lock(s.can, "accept")}>Edit and accept</button>
        <button class="btn small" data-ix="drop" data-id="${esc(s.proposal)}"${lock(s.can, "drop")}>Drop</button></div>
        <form class="ix-form" hidden data-id="${esc(s.proposal)}">
          <label class="field"><span class="label">Type</span><select name="type">${options(TYPES, p.type)}</select></label>
          <label class="field"><span class="label">Label</span><input type="text" name="label" value="${esc(p.title)}"></label>
          <label class="field"><span class="label">Statement</span><textarea name="statement" rows="4">${esc(p.statement)}</textarea></label>
          <div class="ix-bar"><button class="btn small primary" type="submit">Accept with these edits</button>
            <button class="btn small" type="button" data-ix="edit-accept" data-id="${esc(s.proposal)}">Cancel</button></div></form>` : ""}
    </div>`;
  }
  function assistantHtml(text, streaming) {
    const { esc, answerHtml, link, labelOf, kindOf } = ui();
    const { html, cites } = answerHtml({ text, result: !streaming });
    return `<div class="answer${streaming ? " streaming" : ""}">${html || `<p class="empty">Reading the knowledge base.</p>`}</div>
      ${cites.length ? `<div class="sources">${cites.map((id, n) => {
        const k = kindOf(id), pid = k === "claim" ? id.split("#")[0] : id;
        return `<div class="src"><span class="n">${n + 1}</span><div>${link(pid, labelOf(pid), "t")}
          ${k === "claim" ? `<div class="c"><span class="loc">#${esc(id.split("#")[1])}</span> ${esc(labelOf(id))}</div>` : ""}</div></div>`;
      }).join("")}</div>` : ""}`;
  }

  // A recap turn: its paragraphs, with each [[turn:N]] a link to that turn. Code has already dropped citations of turns that do not
  // exist. A click scrolls to the turn and marks it in place, so what a person is typing stays; the address also works in a new tab.
  function recapHtml(text, sid) {
    const { esc } = ui();
    return esc(text).split(/\n{2,}/).map((p) => `<p>${p.replace(/\[\[turn:(\d+)\]\]/g, (_, n) =>
      `<a class="ix-cite" href="${sessionHref(sid, n)}" data-turn="${n}">turn ${n}</a>`).replace(/\n/g, "<br>")}</p>`).join("");
  }
  const nameOf = (rec, id) => ((rec.participants || []).find((p) => p.id === id) || {}).name || id;
  const speaking = (rec) => {
    const w = rec.in_progress;
    if (!w) return "";
    return w.what === "recap" ? "A recap is being written" : `${w.by ? nameOf(rec, w.by) : "Someone"} is speaking`;
  };

  // The thread: the turns in order, each person turn with the suggestions it produced, and the suggestions that cite none at the end.
  function threadHtml(rec, write, hl) {
    const { esc, usd, fmtDate } = ui();
    const person = (t) => t.speaker !== "assistant";
    const personTurns = new Set(rec.turns.filter(person).map((t) => t.n));
    // A suggestion sits under the last person turn it cites (the extraction runs on the turn it has just seen).
    const anchor = (s) => Math.max(0, ...(s.turns || []).filter((n) => personTurns.has(n)));
    const under = {}, loose = [];
    for (const s of rec.suggestions) (anchor(s) ? (under[anchor(s)] ||= []) : loose).push(s);
    const records = rec.turn_records || {};
    // The grounding the extraction dropped from a suggestion, found by its label in the record of the turn it sits under.
    const lostOf = (s) => ((records[anchor(s)] || {}).dropped || []).filter((d) => d.what === "grounding" && d.label === (s.patch || {}).title);
    const turnHtml = (t) => t.kind === "recap"
      ? `<article class="ix-turn assistant recap${t.n === hl ? " hl" : ""}" id="ix-turn-${t.n}"><div class="ix-who"><span class="n">${esc(t.n)}</span>Recap
          <span class="at">${esc(fmtDate(t.at))}</span></div>
          <div><div class="answer ix-recap">${recapHtml(t.text, rec.id)}</div></div></article>`
      : person(t)
      ? `<article class="ix-turn${t.n === hl ? " hl" : ""}" id="ix-turn-${t.n}"><div class="ix-who"><span class="n">${esc(t.n)}</span>${esc(nameOf(rec, t.speaker))}
          <span class="at">${esc(fmtDate(t.at))}</span></div>
          <div><p class="ix-said">${esc(t.text)}</p>
          ${(under[t.n] || []).length ? `<div class="ix-suggs">${under[t.n].map((s) => suggestionHtml(s, write, lostOf(s))).join("")}</div>` : ""}
          ${droppedHtml(records[t.n])}</div></article>`
      : `<article class="ix-turn assistant${t.n === hl ? " hl" : ""}" id="ix-turn-${t.n}"><div class="ix-who"><span class="n">${esc(t.n)}</span>Assistant
          <span class="at">${esc(fmtDate(t.at))}</span></div>
          <div>${assistantHtml(t.text, false)}
          ${records[t.reply_to]?.cost_usd != null ? `<div class="ix-cost">this turn cost ${esc(usd(records[t.reply_to].cost_usd))}</div>` : ""}</div></article>`;
    // The seed: the context the session was started with. It is not a turn (no number, nothing cites it), so it sits above them.
    const seed = rec.frontmatter.seed;
    const seedHtml = seed ? `<article class="ix-turn assistant ix-seed" id="ix-seed"><div class="ix-who">Context
          <span class="at">${esc(nameOf(rec, seed.by))}, ${esc(fmtDate(seed.at))}${seed.source ? `, from ${esc(seed.source)}` : ""}</span></div>
          <div><p class="ix-said">${esc(seed.text)}</p></div></article>` : "";
    return `${seedHtml}${rec.turns.map(turnHtml).join("") || `<p class="empty" style="padding:22px 0">Nothing said yet. Say what you are thinking about.</p>`}
      ${loose.length ? `<div class="ix-suggs" style="padding:18px 0">${loose.map((s) => suggestionHtml(s, write, lostOf(s))).join("")}</div>` : ""}`;
  }
  function metaHtml(rec) {
    const { esc, plural, ago } = ui();
    return `<b>Session</b><button class="copy" data-action="copy" data-text="${esc(rec.id)}">${esc(rec.id)}</button>
      ${rec.frontmatter.kind === "group" ? `<span class="tag fill">group</span>` : ""}${rec.closed ? `<span class="tag ghost">closed</span>` : ""}
      <span>${esc(plural(rec.total_turns, "turn"))}</span><span>${esc((rec.participants || []).map((p) => p.name || p.id).join(", "))}</span>
      <span>started ${esc(ago(rec.frontmatter.created_at))}</span>`;
  }
  // Who is speaking and what this person may do about it: the recap and close buttons, and the reason the box is disabled.
  function controlsHtml(rec, write) {
    const { esc } = ui();
    const mayDo = (a) => may(rec.can, a);
    return `${speaking(rec) ? `<span class="ix-speaking" role="status">${esc(speaking(rec))}</span>` : ""}
      <a class="btn" href="#/x/${NAME}/sessions">All sessions</a>
      ${write && !rec.closed ? `<button class="btn" data-ix="recap"${lock(rec.can, "recap")}${rec.in_progress ? " disabled" : ""}
        title="${esc(whyNot(rec.can, "recap") || "One model call, never automatic: a short where-we-are from the turns, citing them")}">Recap</button>` : ""}
      ${write ? `<button class="btn" data-ix="${rec.closed ? "reopen" : "close"}"${lock(rec.can, "close")}>${rec.closed ? "Reopen" : "Close"}</button>` : ""}
      ${rec.ideas.length ? `<span class="loc">ideas from it: ${rec.ideas.map((i) => `<a href="${ideaHref(i)}">${esc(i)}</a>`).join(", ")}</span>` : ""}`;
  }
  const reasonOf = (rec, write) => !write ? "Your role on this knowledge base lets you read this conversation, not add to it."
    : rec.closed ? "This session is closed: it takes no new turns. Its suggestions can still be decided."
    : rec.in_progress ? `${speaking(rec)}. Say it when that ends: you can keep typing, and this page refreshes by itself.` : "";
  // My private notes: kept in the person's own space on the server, never in the session, the index, git, or an export.
  const mineHtml = (rec) => {
    if (!rec.shared) return "";
    const { esc, sectionHead } = ui();
    return `<section class="section ix-mine">${sectionHead("My notes", "private to you", true)}
      <p class="loc">Only you can read these. They are not part of the session, the index, a snapshot, git, or any export, and the group's Notes below stay the group's.</p>
      <textarea id="ix-mine" rows="5" aria-label="My private notes on this session">${esc(drafts[rec.id]?.mine ?? rec.my_notes ?? "")}</textarea>
      <div class="ix-bar"><button class="btn" data-ix="save-mine">Save my notes</button></div></section>`;
  };

  const POLL_MS = 15000, BUSY_POLL_MS = 3000, BUSY_FAST_MS = 120000, BACKOFF_MAX_MS = 120000;
  const drafts = {};      // by session id: what a person has typed and not sent (`say`) or saved (`mine`), kept across a redraw of the page
  const sig = (rec) => JSON.stringify([rec.total_turns, rec.closed, rec.in_progress, rec.participants.length, rec.ideas,
    rec.suggestions.map((s) => [s.proposal, s.status, s.idea]), rec.turn_records]);
  // What the light state route and the whole session both say, so the page can tell whether it has seen the latest.
  const known = (r) => JSON.stringify([r.digest, typeof r.turns === "number" ? r.turns : r.total_turns, r.closed, r.in_progress]);
  const GONE = { 401: "Your sign-in expired. Reload the page to sign in again.", 403: "You no longer have access to this session.",
    404: "This session no longer exists." };
  let watcher = null;
  // The page asks the server for a few numbers about the session (turns, who is speaking, closed, a digest of the suggestions) every
  // 15 seconds while it is open and visible, and every 3 while someone is speaking (for two minutes of one turn, then every 15). Only
  // when they differ from what it drew does it fetch the whole session, and it draws what changed in place: the thread, who is
  // speaking, the buttons. The boxes a person types in are never redrawn. Nothing is pushed from the server; leaving the page ends the
  // watch, an answer of 401, 403, or 404 ends it with the reason, and other errors slow it down.
  function watch(id, state) {
    watcher?.stop();
    let timer = null, stopped = false, running = false, failures = 0, busyFrom = null;
    const here = () => document.querySelector(`#ix-root[data-id="${CSS.escape(id)}"]`);
    const esc = (v) => ui().esc(v);
    const set = (elId, html) => { const e = document.getElementById(elId); if (e) e.innerHTML = html; };
    function paint(rec) {
      const { toast, plural } = ui();
      state.rec = rec;
      if (sig(rec) === state.sig) { state.known = known(rec); return; }
      const thread = document.getElementById("ix-thread");
      let drawn = true;
      if (thread) {
        if (thread.querySelector(".ix-form:not([hidden])")) drawn = false;       // an edit is open in the thread: draw it at the next look
        else {
          const added = rec.turns.filter((t) => t.n > state.shown);
          thread.innerHTML = threadHtml(rec, state.write, 0);
          if (added.length && state.shown) {
            const who = [...new Set(added.filter((t) => t.speaker !== "assistant").map((t) => nameOf(rec, t.speaker)))];
            toast(`${plural(added.length, "new turn")}${who.length ? ` from ${who.join(", ")}` : ""}`);
          }
          state.shown = rec.total_turns;
        }
      }
      set("ix-meta", metaHtml(rec));
      set("ix-controls", controlsHtml(rec, state.write));
      const reason = reasonOf(rec, state.write);
      const form = document.getElementById("ix-say");
      if (form) {                                                                  // only the Say button is ever disabled: typing never is
        if (form.elements.say) form.elements.say.disabled = !!reason;
        set("ix-why", reason ? esc(reason) : "cmd or ctrl + enter sends. A turn calls a model and costs money.");
      }
      if (drawn) { state.sig = sig(rec); state.known = known(rec); }
    }
    function gone(status) {
      const why = GONE[status];
      state.stopped = why;
      const form = document.getElementById("ix-say");
      if (form?.elements.say) form.elements.say.disabled = true;
      set("ix-why", esc(why));
      ui().toast(why);
      stop();
    }
    async function refresh() {                                                     // the whole session, now
      if (running) return;
      running = true;
      try {
        const rec = await X().get(`/sessions/${ui().enc(id)}`);
        failures = 0;
        if (here() && !stopped) paint(rec);
      } catch (e) {
        if (GONE[e.status]) gone(e.status); else failures++;
      } finally { running = false; }
    }
    async function look() {                                                        // the few numbers; the whole session only if they moved
      if (running) return;
      try {
        const st = await X().get(`/sessions/${ui().enc(id)}/state`);
        failures = 0;
        if (!here() || stopped) return;
        state.rec.in_progress = st.in_progress;
        if (known(st) !== state.known) await refresh();
      } catch (e) {
        if (GONE[e.status]) gone(e.status); else failures++;
      }
    }
    const delay = () => {
      if (failures) return Math.min(POLL_MS * 2 ** failures, BACKOFF_MAX_MS);
      if (!state.rec.in_progress) { busyFrom = null; return POLL_MS; }
      busyFrom ??= Date.now();
      return Date.now() - busyFrom < BUSY_FAST_MS ? BUSY_POLL_MS : POLL_MS;
    };
    function tick() {
      clearTimeout(timer);
      if (stopped || !here()) return stop();
      const next = () => { if (!stopped) timer = setTimeout(tick, delay()); };
      if (document.visibilityState === "hidden" || state.sending) return next();
      look().then(next);
    }
    const onVisible = () => { if (document.visibilityState === "visible" && !stopped && !state.sending) { clearTimeout(timer); tick(); } };
    function stop() { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); if (watcher === handle) watcher = null; }
    const handle = { stop, refresh };
    state.refresh = refresh;
    document.addEventListener("visibilitychange", onVisible);
    timer = setTimeout(tick, delay());
    watcher = handle;
    return handle;
  }

  async function viewSession({ rest, params }) {
    const { esc, enc, can } = ui();
    const id = decodeURIComponent(rest);
    const rec = await X().get(`/sessions/${enc(id)}`);
    const write = can("contributor");
    const hl = +params.get("turn") || 0;
    const reason = reasonOf(rec, write);
    const state = { rec, write, sending: false, sig: sig(rec), known: known(rec), shown: rec.total_turns, refresh: null, stopped: "" };
    const draft = (drafts[id] ||= {});
    return {
      html: `<div id="ix-root" data-id="${esc(id)}">
        <header class="record-head ix-head">
          <div class="eyebrow" id="ix-meta">${metaHtml(rec)}</div>
          <h1 class="title wide">${esc(rec.title)}</h1>
          ${rec.shared ? `<div class="ix-note ix-shared">Every reader of this knowledge base can read this session and its suggestions.</div>` : ""}
          ${(window.AcadusIdeation || {}).sessionNote?.(rec) || ""}
          <div class="actions" id="ix-controls">${controlsHtml(rec, write)}</div>
        </header>
        <div class="ix-thread" id="ix-thread">${threadHtml(rec, write, hl)}</div>
        <form class="ix-say" id="ix-say">
          <textarea name="text" rows="3" aria-label="What you want to say"
            placeholder="Say what you think. Questions, ideas, hypotheses, assumptions, and decisions you state come back as suggestions.">${esc(draft.say || "")}</textarea>
          <div class="ix-bar"><button class="btn signal" type="submit" name="say" ${reason ? "disabled" : ""}>Say</button>
            <span class="why" id="ix-why">${reason ? esc(reason) : "cmd or ctrl + enter sends. A turn calls a model and costs money."}</span></div>
        </form>
        ${mineHtml(rec)}
        ${notesBlockSession(id, rec, write)}
      </div>`,
      mount() {
        const root = document.getElementById("ix-root"), thread = document.getElementById("ix-thread");
        const target = hl && document.getElementById(`ix-turn-${hl}`);
        if (target) target.scrollIntoView({ block: "center" }); else if (rec.turns.length) document.getElementById("ix-say").scrollIntoView({ block: "end" });
        watch(id, state);
        const form = document.getElementById("ix-say");
        const area = form.elements.text;
        area.addEventListener("input", () => { draft.say = area.value; });
        document.getElementById("ix-mine")?.addEventListener("input", (e) => { draft.mine = e.target.value; });
        area.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit(); } });
        form.addEventListener("submit", (e) => {
          e.preventDefault();
          const text = area.value.trim();
          if (!text || form.elements.say.disabled) return;
          send(id, text, form, thread, state.rec.turns.length + 1, state);
        });
        root.addEventListener("submit", (e) => {
          const f = e.target.closest(".ix-form");
          if (!f) return;
          e.preventDefault();
          const p = state.rec.suggestions.find((s) => s.proposal === f.dataset.id)?.patch || {};
          const body = {};
          if (f.elements.type.value !== p.type) body.type = f.elements.type.value;
          if (f.elements.label.value !== p.title) body.label = f.elements.label.value;
          if (f.elements.statement.value !== p.statement) body.statement = f.elements.statement.value;
          act(f.querySelector("button[type=submit]"), () => X().post(`/suggestions/${enc(f.dataset.id)}/accept`, body), acceptedMessage);
        });
        root.addEventListener("click", (e) => {
          const a = e.target.closest("a.ix-cite");
          if (!a || !root.contains(a)) return;
          const t = document.getElementById(`ix-turn-${a.dataset.turn}`);
          if (!t) return;
          e.preventDefault();
          root.querySelectorAll(".ix-turn.hl").forEach((x) => x.classList.remove("hl"));
          t.classList.add("hl");
          t.scrollIntoView({ block: "center" });
        });
        listen(root, {
          accept: (el) => act(el, () => X().post(`/suggestions/${enc(el.dataset.id)}/accept`, {}), acceptedMessage),
          drop: (el) => act(el, () => X().post(`/suggestions/${enc(el.dataset.id)}/drop`, {}), "Dropped. It will not be suggested again."),
          "edit-accept": (el) => { const f = root.querySelector(`.ix-form[data-id="${CSS.escape(el.dataset.id)}"]`); f.hidden = !f.hidden; },
          "save-notes": (el) => act(el, () => X().put(`/sessions/${enc(id)}/notes`, { text: el.closest(".notes-block").querySelector("textarea").value }), "Notes saved"),
          "save-mine": (el) => inPlace(el, state, async () => { await X().put(`/sessions/${enc(id)}/my-notes`, { text: document.getElementById("ix-mine").value }); delete draft.mine; },
            "Saved. Only you can read your notes."),
          recap: (el) => runRecap(el, id, state),
          close: (el) => inPlace(el, state, () => X().post(`/sessions/${enc(id)}/close`, {}), "Closed. It takes no new turns."),
          reopen: (el) => inPlace(el, state, () => X().post(`/sessions/${enc(id)}/reopen`, {}), "Reopened."),
        });
      },
    };
  }
  const notesBlockSession = (id, rec, write) => notesBlock(id, "session", rec.sections.Notes, write, "No notes yet.");

  // An action that changes the session but not what the person is typing: run it, say what happened, and look again in place.
  async function inPlace(el, state, fn, done) {
    el.disabled = true;
    try { await fn(); ui().toast(done); await state.refresh?.(); }
    catch (e) { ui().toast(e.message); }
    finally { el.disabled = false; }
  }
  // A recap is one model call: it streams no text, ends with one `ideation` event, and the page then looks again in place.
  function runRecap(el, id, state) {
    const { api, toast } = ui();
    el.disabled = true;
    state.sending = true;
    const finish = () => { state.sending = false; el.disabled = false; state.refresh?.(); };
    X().post(`/sessions/${ui().enc(id)}/recap`, {})
      .then((r) => api.stream(r.id, (ev) => {
        if (ev.type !== "ideation") return;
        if (ev.status !== "success") toast(`The recap failed: ${ev.error || "no reason given"}`);
        else toast(`Recap added as turn ${ev.turn}`);
        for (const n of ev.notes || []) toast(n);
        finish();
      }, () => { toast("The recap was interrupted; looking at the session again."); finish(); }))
      .catch((e) => { toast(e.message); finish(); });
  }
  function acceptedMessage(r) {
    const a = r.applied || {};
    const dropped = (a.grounding_dropped || []).length;
    if (r.outcome && r.outcome !== "approved") return `Not applied: this is ${r.outcome}${r.note ? `. ${r.note}` : ""}.`;
    return `Accepted${a.idea ? ` as ${a.idea}` : ""}${dropped ? `. ${ui().plural(dropped, "grounding entry", "grounding entries")} did not hold and ${dropped === 1 ? "was" : "were"} left out` : ""}`;
  }

  // Say something: the person's turn appears at once, the reply streams in, and the page is drawn again when the turn ends.
  function send(id, text, form, thread, next, state) {
    const { esc, api, toast, reload, fmtDate } = ui();
    state.sending = true;                                                   // the page's own look at the session waits for the turn
    const area = form.elements.text;
    area.value = "";                                                        // the words are in the thread now; the box stays open for the next ones
    (drafts[id] ||= {}).say = "";
    form.querySelectorAll("button").forEach((el) => { el.disabled = true; });
    thread.querySelector("p.empty")?.remove();
    thread.insertAdjacentHTML("beforeend", `<article class="ix-turn" id="ix-turn-${next}"><div class="ix-who"><span class="n">${next}</span>You</div><div><p class="ix-said">${esc(text)}</p></div></article>
      <article class="ix-turn assistant" id="ix-live"><div class="ix-who"><span class="n">${next + 1}</span>Assistant</div><div id="ix-live-body"><p class="ix-trace"></p>
        <div class="answer streaming"><p class="empty">Reading the knowledge base.</p></div></div></article>`);
    document.getElementById("ix-live").scrollIntoView({ block: "center" });
    const t = { text: "", tools: [] };
    const paint = () => {
      const body = document.getElementById("ix-live-body");
      if (!body) return;
      body.innerHTML = `<p class="ix-trace">${t.tools.map((n) => `<span>${esc(n)}</span>`).join("")}</p>${assistantHtml(t.text, true)}`;
    };
    const failed = (msg) => { document.getElementById("ix-live")?.remove(); document.getElementById(`ix-turn-${next}`)?.remove(); toast(msg);
      if (!area.value) { area.value = text; drafts[id].say = text; }
      form.querySelectorAll("button").forEach((el) => { el.disabled = false; }); state.sending = false; };
    const lost = () => { toast("The turn was interrupted; reloading the session."); reload(); };
    const onEvent = (ev) => {
      if (ev.type === "tool_use") { t.tools.push(ev.name); paint(); }
      else if (ev.type === "text") { t.text += ev.delta; paint(); }
      else if (ev.type === "final") { t.text = ev.text; paint(); }
      else if (ev.type === "notice") toast(ev.text);
      else if (ev.type === "error") { toast(ev.text); reload(); }           // after the turn started: the session shows what was stored
      else if (ev.type === "ideation") {
        if (ev.status !== "success") toast(`The reply failed: ${ev.error || "no reason given"}. ${ev.stored === false ? "Nothing was stored." : "What you said is kept."}`);
        else if (ev.suggested?.length) toast(`${ui().plural(ev.suggested.length, "suggestion")} filed from this turn`);
        for (const n of ev.notes || []) toast(n);                           // notes are for the person who ran the turn, not the record
        if (ev.stored === false && !drafts[id].say) drafts[id].say = text;  // the server kept nothing: give the text back
        reload();
      }
    };
    X().post(`/sessions/${ui().enc(id)}/say`, { text })
      .then((r) => api.stream(r.id, onEvent, lost))
      .catch((e) => failed(e.message));                                     // refused before it started: nothing was stored
  }

  // The Review page: what an ideation proposal says, readable, above the patch the core shows ---------
  function sessionLine(patch) {
    return patch.session ? `<div class="loc">from <a href="${sessionHref(patch.session, (patch.turns || [])[0])}">${ui().esc(patch.session)}${(patch.turns || []).length ? `, ${ui().esc(turnsLabel(patch.turns))}` : ""}</a></div>` : "";
  }
  // Evidence that is a result of a test run (`kind: "result"`) is shown as its id and quote, with no link: the core's evidence
  // list leaves such items out, since it links every item to a paper.
  function resultEvidence(p) {
    const { esc, quote } = ui();
    const rows = (p.evidence || []).filter((e) => e && e.kind === "result");
    return rows.length ? `<div class="ev">${rows.map((e) => `<div><code>${esc(e.paper_id)}</code>: ${quote(e.quote || e.evidence, e.location)}</div>`).join("")}</div>` : "";
  }
  const proposals = {
    "ideation-suggest": (p) => {
      const q = p.patch || {}, { esc } = ui();
      return `<div class="ix-review"><div class="row-meta">${typeTag(q.type)}<b>${esc(q.title)}</b></div><p class="st">${esc(q.statement)}</p>
        ${(q.grounding || []).length ? groundingList(q.grounding) : `<div class="g"><span class="muted">No grounding yet.</span></div>`}${sessionLine(q)}</div>${resultEvidence(p)}`;
    },
    "ideation-ground": (p) => {
      const q = p.patch || {}, { esc } = ui();
      return `<div class="ix-review"><div class="row-meta"><span class="tag ghost">idea</span><a href="${ideaHref(q.idea_id)}">${esc(q.idea_id)}</a></div>${groundingList([q])}</div>${resultEvidence(p)}`;
    },
    "ideation-contribute": (p) => {
      const q = p.patch || {}, b = q.body || {}, { esc, fmtDate } = ui();
      const grounding = (b.grounding || []).map((e) => ({ ...e, layer: "local" }));
      return `<div class="ix-review"><div class="row-meta"><span class="tag ghost">from ${esc(q.contributor)}</span>${typeTag(b.type)}<b>${esc(b.title)}</b>
        <span class="ver">v${esc(b.version)}</span></div><p class="st">${esc(b.statement)}</p>
        ${(b.versions || []).length ? `<div class="loc">${esc((b.versions || []).length)} earlier version${b.versions.length === 1 ? "" : "s"} kept, the first by ${esc(b.versions[0].by)} on ${esc(fmtDate(b.versions[0].at))}</div>` : ""}
        <div class="loc">authors ${esc((b.authors || []).join(", ") || "none given")}${b.conversation ? "; drawn from a conversation in their knowledge base" : ""}</div>
        ${grounding.length ? groundingList(grounding) : `<div class="g"><span class="muted">No grounding.</span></div>`}</div>`;
    },
    "ideation-edit": (p) => {
      const q = p.patch || {}, { esc } = ui();
      return `<div class="ix-review"><div class="row-meta"><span class="tag ghost">idea</span><a href="${ideaHref(q.idea_id)}">${esc(q.idea_id)}</a>
        <span class="label">written against version</span><b>${esc(q.base_version)}</b></div>${changeLines(q.changes)}
        <div class="loc">An author of the idea or a maintainer accepts it on <a href="${ideaHref(q.idea_id)}">the idea's page</a>; the proposer becomes an author.</div></div>`;
    },
    "ideation-status": (p) => {
      const q = p.patch || {}, { esc } = ui();
      return `<div class="ix-review"><div class="row-meta"><span class="tag ghost">idea</span><a href="${ideaHref(q.idea_id)}">${esc(q.idea_id)}</a>
        <span class="label">new status</span>${stateTag(q.status)}
        ${q.result ? `<span class="label">because of</span><code>${esc(q.result)}</code>` : ""}</div></div>${resultEvidence(p)}`;
    },
  };

  window.AcadusExt.register({
    name: NAME,
    nav: [{ path: "ideas", label: "Ideas" }, { path: "sessions", label: "Sessions" }],
    views: { "": viewIdeas, ideas: viewIdeas, idea: viewIdea, result: viewResult, sessions: viewSessions, session: viewSession, ...((window.AcadusIdeation || {}).views || {}) },
    proposals,
  });
})();
