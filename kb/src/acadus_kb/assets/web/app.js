// acadus-kb web: hash router, views, search palette, drag-and-drop.
// Views only talk to window.api (api.js), one method per /api endpoint.
(() => {
  "use strict";
  const api = window.api;
  const phone = window.AcadusPhone;     // phone.js, the layout for small screens
  const main = document.getElementById("main");
  const rail = document.getElementById("rail");
  const overlay = document.getElementById("overlay");
  const S = { nodes: new Map(), localNodes: new Map(), layer: null, overview: null, staged: [], plan: null, job: null, thread: [], token: 0, path: null, palette: null,
    tasks: {}, dupChoice: {}, nearChoice: {}, me: null, info: null };
  // On the org server the page is /kb/<slug>/ and carries this meta tag; S.me and S.info say who is signed in and their role.
  const HOSTED = document.querySelector('meta[name="acadus-kb-server"]')?.content || null;
  const ROLE_RANK = { reader: 1, contributor: 2, maintainer: 3, owner: 4 };
  const can = (role) => !HOSTED || (ROLE_RANK[S.info?.role] || 0) >= ROLE_RANK[role];

  // Helpers ---------------------------------------------------------------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const enc = encodeURIComponent;
  const human = (rel) => String(rel).replace(/-/g, " ");
  const plural = (n, w, pl = `${w}s`) => `${n} ${n === 1 ? w : pl}`;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const fmtDate = (d) => { if (!d) return ""; const [y, m, day] = d.slice(0, 10).split("-"); return `${+day} ${MONTHS[+m - 1]} ${y}`; };
  const ago = (iso) => {
    const h = (Date.now() - new Date(iso)) / 36e5;
    if (h < 0.03) return "just now";
    if (h < 1) return `${Math.round(h * 60)} min ago`;
    if (h < 36) return `${Math.round(h)} h ago`;
    return `${Math.round(h / 24)} days ago`;
  };
  const surname = (name) => name.split(" ").slice(1).join(" ") || name;
  const authorsShort = (a = []) => a.length === 1 ? a[0] : a.length === 2 ? `${surname(a[0])} and ${surname(a[1])}` : a.length ? `${surname(a[0])} et al.` : "";
  const trunc = (s, n) => (s && s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s || "");
  const SENTINELS = ["Not stated by the authors.", "Not enough text to determine."];
  const KIND_ORDER = ["paper", "concept", "challenge", "claim"];
  const STATUSES = ["open", "active", "addressed", "contested", "retired"];
  const READING = ["unread", "skimmed", "reading", "read"];

  const CLAIM_ID = /^([A-Za-z0-9][A-Za-z0-9._-]*)#c(\d+)$/;      // <paper id>#c<digits>; anything else with a # is not a claim
  const isClaim = (id) => CLAIM_ID.test(id);
  const kindOf = (id) => S.nodes.get(id)?.kind || (isClaim(id) ? "claim" : String(id).startsWith("ext:") ? "external" : "paper");
  const labelOf = (id) => S.nodes.get(id)?.label || id;
  const paperShort = (id) => {
    const m = String(id).match(/^([a-z]+?)(\d{4})[a-z]/);
    return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}` : trunc(labelOf(id), 22);
  };
  const shortLabel = (id) => {
    const k = kindOf(id);
    if (k === "paper") return paperShort(id);
    if (k === "claim") return `${paperShort(id.split("#")[0])} #${id.split("#")[1]}`;
    return labelOf(id);
  };
  // A record of an upstream is opened with ?layer=<name>; inside such a page every link keeps the layer (S.layer),
  // and a link given an explicit layer (a search hit, a list row) uses that one. local is the default and is left out.
  function href(id, kind = kindOf(id), layer) {
    const l = layer === undefined ? S.layer : layer;
    const lq = l && l !== "local" ? `layer=${enc(l)}` : "";
    const claim = kind === "claim" && CLAIM_ID.exec(id);
    if (claim) return `#/paper/${enc(claim[1])}?claim=c${claim[2]}${lq ? `&${lq}` : ""}`;
    const path = kind === "concept" ? `#/concept/${enc(id)}` : kind === "challenge" ? `#/challenge/${enc(id)}` : `#/paper/${enc(id)}`;
    return lq ? `${path}?${lq}` : path;
  }
  const link = (id, text, cls = "", layer) => `<a class="${cls}" href="${href(id, undefined, layer)}" data-peek="${esc(id)}">${esc(text ?? labelOf(id))}</a>`;
  // Where a record came from: shown only when the knowledge base has upstreams, so the one without looks as it always did.
  const layerTag = (layer) => layer ? `<span class="tag layer${layer === "local" ? " local" : ""}" title="${layer === "local" ? "this knowledge base" : `upstream ${esc(layer)}`}">${esc(layer)}</span>` : "";
  const alsoIn = (row) => (row.also_in || []).length
    ? `<span class="also">also in ${row.also_in.map((a) => `<a href="${href(a.id, "paper", a.layer)}">${esc(a.layer)}</a>`).join(", ")}</span>` : "";
  const statusTag = (s) => `<span class="tag st-${esc(s)}">${esc(s)}</span>`;
  const rd = (s) => `<span class="rd ${esc(s)}" title="${esc(s)}"></span>`;
  // Vocabulary mappings (docs/agents/kb/vocabulary.md). The words say how the other knowledge base's entry relates to this one.
  const MAP_WORDS = { "skos:exactMatch": "same as", "skos:closeMatch": "close to", "skos:broadMatch": "broader than",
    "skos:narrowMatch": "narrower than", "skos:relatedMatch": "related to" };
  const MAP_HOW = { "semapv:LexicalMatching": "matched by label", "semapv:ManualMappingCuration": "curated by a person",
    "semapv:SemanticSimilarityThresholdMatching": "suggested by the model" };
  const mapHow = (m) => `${MAP_HOW[m.mapping_justification] || m.mapping_justification}${m.author_id ? ` (${esc(m.author_id)})` : ""}`
    + `${m.confidence != null ? `, confidence ${Math.round(m.confidence * 100)}%` : ""}${m.mapping_date ? `, ${fmtDate(m.mapping_date)}` : ""}`;
  function mappingsSection(rec) {
    const ms = rec.mappings || [];
    if (!ms.length) return "";
    return `<section class="section" id="mappings">${sectionHead("Mappings", plural(ms.length, "mapping"), true)}
      ${ms.map((m) => `<div class="edge mapping"><span class="rel">${layerTag(m.other.layer)} ${esc(m.words)}</span>
        <a class="l" href="${href(m.other.id, rec.kind, m.other.layer)}">${esc(m.other.label || m.other.id)}</a>
        <div class="ev">${mapHow(m)}${m.comment ? `. ${esc(m.comment)}` : ""}</div></div>`).join("")}</section>`;
  }
  const entryCard = (layer, label, definition) => `<div class="entry">${layerTag(layer)}<b>${esc(label)}</b>
    <p>${definition ? esc(definition) : `<span class="muted">No definition.</span>`}</p></div>`;
  function mapProposal(p) {
    const q = p.patch;
    if (p.kind === "remap") {
      const sug = q.suggested || [];
      return `<div class="mapcmp">
        <div class="entry">${layerTag(q.upstream)}<b>${esc(q.old_object_label)}</b><p><span class="muted">no longer in ${esc(q.upstream)}</span></p></div>
        <div class="mid"><span class="tag map">${esc(MAP_WORDS[q.predicate_id])}</span></div>
        <div class="entry">${layerTag("local")}<b>${esc(labelOf(q.subject_id))}</b><p><span class="muted">${esc(q.subject_type)}</span></p></div></div>
        <fieldset class="choices"><legend class="label">Pick what the mapping points to</legend>
          ${sug.map((c) => `<label><input type="radio" name="choice-${esc(p.id)}" value="${esc(c.object_id)}"> ${esc(c.object_label)} <span class="loc">${esc(c.object_id)}, ${Math.round(c.score * 100)}% alike</span></label>`).join("")}
          <label><input type="radio" name="choice-${esc(p.id)}" value="" ${sug.length ? "" : "checked"}> Drop the mapping</label></fieldset>`;
    }
    return `<div class="mapcmp">
      ${entryCard(q.upstream, q.object_label, q.object_definition)}
      <div class="mid"><span class="loc">${esc(q.upstream)} entry is</span><span class="tag map">${esc(MAP_WORDS[q.predicate_id])}</span>
        <span class="loc">the local ${esc(q.subject_type)}</span>${q.confidence != null ? `<span class="loc">confidence ${Math.round(q.confidence * 100)}%</span>` : ""}</div>
      ${entryCard("local", labelOf(q.subject_id), q.subject_definition)}</div>`;
  }
  const quote = (ev, loc) => ev ? `<span class="quote">${esc(ev)}</span>${loc ? ` <span class="loc">${esc(loc)}</span>` : ""}` : "";
  // Contributions (docs/agents/kb/teams.md#contributing): who sent it, what it holds, and what approving does about the card.
  const CONTRIB = ["contribute-paper", "contribute-concept"];
  const attribution = (fm) => fm.contributed_by
    ? `<div class="loc attribution">contributed by ${esc(fm.contributed_by)}${fm.contributed_at ? ` on ${fmtDate(fm.contributed_at)}` : ""}</div>` : "";
  function contribProposal(p) {
    const c = p.contribution || {}, q = p.patch || {};
    if (c.error) return `<p class="empty">${esc(c.error)}</p>`;
    const who = `<span class="tag ghost">from ${esc(c.contributor || q.contributor)}</span>`;
    if (p.kind === "contribute-concept") {
      const links = c.links || [], placed = links.some((l) => l.slug);
      const concepts = [...S.nodes].filter(([, n]) => n.kind === "concept").sort((a, b) => String(a[1].label).localeCompare(b[1].label));
      return `<div class="contrib">
        <div class="row-meta">${who}<span class="tag">${esc(q.subject_type)}</span>${c.existing ? `<span class="tag signal">already here as ${esc(c.existing)}</span>` : ""}</div>
        <div class="mapcmp one">${entryCard(null, q.label, q.definition)}</div>
        ${(q.aliases || []).length ? `<div class="loc">also called ${esc(q.aliases.join(", "))}</div>` : ""}
        <dl class="kv"><dt>${q.subject_type === "challenge" ? "About" : "Parents"}</dt><dd>${links.map((l) => l.slug ? link(l.slug, l.label, "", null)
          : `<span class="muted">${esc(l.label)} (not in this knowledge base)</span>`).join(", ")}</dd></dl>
        ${placed ? "" : `<label class="field"><span class="label">Place it under</span><select id="target-${esc(p.id)}">
          <option value="">choose a concept</option>${concepts.map(([id, n]) => `<option value="${esc(id)}">${esc(n.label)}</option>`).join("")}</select></label>`}
      </div>`;
    }
    const f = q.fields || {}, card = c.card || {}, ids = f.source_ids || {};
    const cost = card.action === "pay" ? `<span class="tag signal">card to pay for, about ${usd(card.estimate_usd)}</span>`
      : card.action === "keep" ? `<span class="tag ghost">keeps its own card</span>`
      : `<span class="tag fill">${card.action === "reuse" ? "card reused, quotes checked" : "card reused, quotes as sent"}</span>`;
    return `<div class="contrib">
      <div class="row-meta">${who}${cost}<span class="tag ghost">${c.has_pdf ? "with their PDF" : "no PDF"}</span>
        ${c.existing ? `<span class="tag signal">already here as ${link(c.existing, paperShort(c.existing), "", null)}</span>` : ""}</div>
      <dl class="kv"><dt>Title</dt><dd>${esc(f.title)}</dd>
        <dt>Authors</dt><dd>${esc((f.authors || []).join(", ")) || "<span class=\"muted\">none given</span>"}</dd>
        ${f.year || f.venue ? `<dt>Published</dt><dd>${esc([f.venue, String(f.venue || "").includes(String(f.year)) ? null : f.year].filter(Boolean).join(", "))}</dd>` : ""}
        ${Object.keys(ids).length ? `<dt>Ids</dt><dd class="mono">${Object.entries(ids).map(([k, v]) => `${esc(k)} ${esc(v)}`).join("<br>")}</dd>` : ""}
        ${c.model ? `<dt>Card</dt><dd>made with ${esc(c.model)}</dd>` : ""}</dl>
      ${card.reason ? `<p class="muted">${esc(card.reason[0].toUpperCase() + card.reason.slice(1))}.</p>` : ""}
      ${(c.claims || []).length ? `<div class="ev">${c.claims.map((x) => `<div><b>${esc(x.text)}</b><br>${quote(x.evidence, x.location)}</div>`).join("")}</div>` : ""}
      ${(c.concepts || []).length || (c.challenges || []).length ? `<div class="row-meta" style="margin-top:12px"><span class="label">links</span>
        ${(c.concepts || []).map((x) => `<span class="tag">${esc(x)}</span>`).join("")}${(c.challenges || []).map((x) => `<span class="tag ghost">${esc(x)}</span>`).join("")}</div>` : ""}
      ${c.team_notes ? `<div class="label" style="margin-top:14px">Team notes they share</div><div class="notes">${md(c.team_notes)}</div>` : ""}
    </div>`;
  }
  function myContributions(rows) {
    if (!rows || !rows.length) return "";
    const where = (r) => r.result?.paper_id ? link(r.result.paper_id, r.title, "", null)
      : r.result?.slug ? `<a href="${href(r.result.slug, r.kind, null)}">${esc(r.title)}</a>` : esc(r.title || r.item);
    return `<section class="section">${sectionHead("My contributions", "what you sent here, newest first", true)}
      ${rows.map((r) => `<div class="resolved-row"><span class="d">${fmtDate(r.sent_at)}</span>
        <span class="tag ${r.status === "approved" ? "fill" : r.status === "open" || r.status === "queued" ? "" : "ghost"}">${esc(r.status)}</span>
        <span>${esc(r.kind)} ${where(r)}${r.note ? ` <span class="muted">${esc(r.note)}</span>` : ""}</span></div>`).join("")}</section>`;
  }

  function toast(msg) {
    const d = document.createElement("div");
    d.textContent = msg;
    $("#toast").append(d);
    setTimeout(() => d.remove(), 3400);
  }

  // Tasks: heal, promote, and retry runs streamed into a slot on the page. --
  const usd = (x) => `$${(x || 0).toFixed(2)}`;
  function taskHtml(t) {
    if (!t) return "";
    const d = t.done;
    return `<div class="task">
      <div class="log">${t.log.map((l) => `<div><span class="ts">${l.t.toTimeString().slice(0, 8)}</span>${esc(l.text)}</div>`).join("")}</div>
      ${d ? `<div class="task-done${d.status === "success" ? "" : " bad"}">${esc(d.status === "success" ? "Done" : d.status)}${d.reason ? `: ${esc(d.reason)}` : ""}.
        ${plural(d.calls || 0, "model call")}, ${usd(d.cost_usd)}</div>` : ""}</div>`;
  }
  function paintTask(slot) {
    const el = document.getElementById(`task-${slot}`);
    if (el) { el.innerHTML = taskHtml(S.tasks[slot]); const log = el.querySelector(".log"); if (log) log.scrollTop = log.scrollHeight; }
  }
  function runTask(slot, title, start, after) {
    const t = { title, log: [{ t: new Date(), text: title }], done: null };
    S.tasks[slot] = t;
    paintTask(slot);
    start((ev) => {
      if (ev.type === "log") t.log.push({ t: new Date(), text: ev.text });
      else if (ev.type === "stage" && ev.state === "running") t.log.push({ t: new Date(), text: `${ev.stage}` });
      else if (ev.type === "error") t.done = { status: "failure", reason: ev.text };
      else if (ev.type === "done") t.done = ev.run;
      paintTask(slot);
      if (ev.type === "done" || ev.type === "error") { refreshMeta(); after?.(t.done); }
    });
  }

  // Markdown, the subset the renderer and the synthesis stage emit. --------
  function inline(src, opts = {}) {
    // Wikilinks become placeholders first, so emphasis may wrap them.
    const links = [];
    let h = esc(src.replace(/\[\[([^\]]+)\]\]/g, (_, inner) => {
      const [target, label] = inner.split("|");
      const id = target.replace(/^(papers|concepts|challenges)\//, "").replace(/\.md$/, "");
      let html;
      if (opts.cite && !label) html = opts.cite(id);
      else if (!label && kindOf(id) === "paper") html = link(id, paperShort(id), "wl cite-chip");
      else html = link(id, label, "wl");
      links.push(html);
      return `\u0000${links.length - 1}\u0000`;
    }));
    h = h.replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[\s(])[_*]([^_*]+)[_*](?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
    return h.replace(/\u0000(\d+)\u0000/g, (_, i) => links[+i]);
  }
  function md(src, opts = {}) {
    if (!src || !src.trim()) return "";
    return src.replace(/\r/g, "").trim().split(/\n{2,}/).map((b) => {
      b = b.trim();
      if (/^#{1,3} /.test(b)) {
        const [h, ...rest] = b.split("\n");
        return `<h3>${inline(h.replace(/^#{1,3} /, ""), opts)}</h3>${rest.length ? md(rest.join("\n"), opts) : ""}`;
      }
      const items = (s) => `<ul>${s.split(/\n(?=- )/).map((li) => `<li>${inline(li.slice(2), opts)}</li>`).join("")}</ul>`;
      if (/^- /.test(b)) return items(b);
      const lead = b.match(/^([^\n]+)\n(- [\s\S]*)$/);
      if (lead) return `<p>${inline(lead[1], opts)}</p>${items(lead[2])}`;
      return `<p>${inline(b.replace(/\n/g, " "), opts)}</p>`;
    }).join("");
  }
  const prose = (text) => {
    if (!text || !text.trim()) return `<p class="empty">Not yet extracted.</p>`;
    if (SENTINELS.includes(text.trim())) return `<p class="empty">${esc(text.trim())}</p>`;
    return md(text);
  };
  function parseState(text) {
    text = text.replace(/<!--[\s\S]*?-->/g, "").trim();     // the GENERATED block markers are not part of the prose
    let banner = null;
    const m = text.match(/^> \[!warning\] Stale synthesis:(.*)$/m);
    if (m) { banner = m[1].trim(); text = text.replace(m[0], "").trim(); }
    const heads = [...text.matchAll(/^### (.+)$/gm)];
    const parts = {};
    heads.forEach((h, i) => { parts[h[1].trim()] = text.slice(h.index + h[0].length, i + 1 < heads.length ? heads[i + 1].index : text.length).trim(); });
    return { banner, parts, raw: heads.length ? null : text };
  }

  // Shared blocks -----------------------------------------------------------
  const sectionHead = (title, count = "", thin = false) =>
    `<div class="section-head${thin ? " thin" : ""}"><h2>${esc(title)}</h2><span class="count">${count}</span></div>`;

  const tech = (path) => `<span class="desk-only">${esc(path)}</span>`;     // where a file lives, left out on a phone
  function ego(rootId, nb) {
    const W = 440, H = 290, cx = W / 2, cy = H / 2, r = 92;
    const others = nb.nodes.filter((n) => n.id !== rootId && n.depth === 1)
      .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)).slice(0, 16);
    const pts = others.map((n, i) => {
      const a = -Math.PI / 2 + (i / Math.max(others.length, 1)) * Math.PI * 2;
      return { n, x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r * 0.86, right: Math.cos(a) >= -0.01 };
    });
    const shape = (k, x, y, s = 5) => k === "concept" || k === "challenge"
      ? `<rect class="k-${k}" x="${x - s}" y="${y - s}" width="${2 * s}" height="${2 * s}"/>`
      : `<circle class="k-${k}" cx="${x}" cy="${y}" r="${s}"/>`;
    return `<svg class="ego" viewBox="0 0 ${W} ${H}" role="img" aria-label="Neighbourhood">
      ${pts.map((p) => `<line x1="${cx}" y1="${cy}" x2="${p.x}" y2="${p.y}"/>`).join("")}
      ${pts.map((p) => `<a href="${href(p.n.id, p.n.kind)}"><title>${esc(p.n.label)}</title>${shape(p.n.kind, p.x, p.y)}
        <text x="${p.x + (p.right ? 9 : -9)}" y="${p.y + 3}" text-anchor="${p.right ? "start" : "end"}">${esc(trunc(shortLabel(p.n.id), 19))}</text></a>`).join("")}
      <g class="center">${shape(kindOf(rootId), cx, cy, 8)}<text x="${cx}" y="${cy + 24}" text-anchor="middle">${esc(trunc(shortLabel(rootId), 26))}</text></g>
    </svg>`;
  }

  // Extensions ------------------------------------------------------------
  // An enabled extension's script (loaded between api.js and this file) calls AcadusExt.register({ name, nav, views }): nav is
  // [{ path, label }] for the rail after the core entries, views maps a path to render({ path, rest, params }), which returns
  // HTML or { html, mount } like a core view. A view is at #/x/<name>/<path>; "" is the extension's front page, and a key that
  // is a prefix of the address ("memos" for "memos/a") gets the remainder as `rest`. Scripts reach the page's helpers through
  // AcadusExt.ui, which they read inside a render function, since it is set after they load.
  // Nothing an extension supplies may stop the core: its nav and views are normalised when it registers, and each of its
  // entries and renders runs in a try, so a broken script costs its own entries and view and nothing else.
  // An extension may also give `proposals: { kind: render(p) }`: the Review page shows the returned HTML under the summary of
  // an open proposal of that kind (kinds are prefixed with the extension's name, so no core kind has one).
  const EXT = new Map();
  let ready = false;   // set after the first render; a registration after that draws the rail and, if it is the open page, the view
  const isExtPath = (name) => S.path === `x/${name}` || (S.path || "").startsWith(`x/${name}/`);
  function registerExt(def) {
    try {
      if (!def || !/^[a-z][a-z0-9-]*$/.test(def.name || "")) throw new Error("an extension needs a name");
      const nav = (Array.isArray(def.nav) ? def.nav : [])
        .filter((n) => n && typeof n.path === "string" && typeof n.label === "string").map((n) => ({ path: n.path, label: n.label }));
      const views = Object.create(null);
      if (def.views && typeof def.views === "object") {
        for (const k of Object.keys(def.views)) if (typeof def.views[k] === "function") views[k] = def.views[k];
      }
      const proposals = Object.create(null);
      if (def.proposals && typeof def.proposals === "object") {
        for (const k of Object.keys(def.proposals)) {
          if (typeof def.proposals[k] !== "function") continue;
          if (k.startsWith(`${def.name}-`)) proposals[k] = def.proposals[k];
          else console.warn(`acadus-kb extension ${def.name}: proposal kind ${k} ignored; an extension's kinds start with "${def.name}-"`);
        }
      }
      EXT.set(def.name, { nav, views, proposals });
      if (ready) { renderRail(); if (isExtPath(def.name)) route(); }
    } catch (err) { console.error("acadus-kb extension not registered:", err); }
  }
  function extNav() {
    const out = [];
    for (const [name, d] of EXT) {
      try { for (const { path, label } of d.nav) out.push([path ? `x/${name}/${path}` : `x/${name}`, label]); }
      catch (err) { console.error(`acadus-kb extension ${name}: nav skipped`, err); }
    }
    return out;
  }
  const navItems = () => [...NAV, ...extNav()];
  const isExtProposal = (kind) => [...EXT.values()].some((d) => Object.hasOwn(d.proposals, kind));
  function extProposalHtml(p) {
    for (const [name, d] of EXT) {
      if (!Object.hasOwn(d.proposals, p.kind)) continue;
      try { return String(d.proposals[p.kind](p) ?? ""); }
      catch (err) { console.error(`acadus-kb extension ${name}: proposal view skipped`, err); }
    }
    return "";
  }
  const extFailed = (name, err) => `<div class="empty">The ${esc(name)} extension could not show this page: ${esc(err?.message || err)}</div>`;
  async function viewExt([name, rest = ""], params) {
    const views = EXT.get(name)?.views;
    const key = !views ? undefined : Object.hasOwn(views, rest) ? rest
      : Object.keys(views).filter((k) => k && rest.startsWith(`${k}/`)).sort((a, b) => b.length - a.length)[0];
    if (key === undefined) return `<h1 class="title">Nothing at ${esc(`x/${name}/${rest}`)}</h1><a class="btn" href="#/">Back to today</a>`;
    try {
      const out = await views[key]({ path: rest, rest: rest === key ? "" : rest.slice(key.length + 1), params });
      if (out == null) return "";
      if (typeof out !== "object") return String(out);
      const mount = out.mount;
      return { html: String(out.html ?? ""), mount: typeof mount === "function" ? () => { try { mount(); } catch (err) { console.error(err); } } : undefined };
    } catch (err) {
      console.error(`acadus-kb extension ${name}:`, err);
      return extFailed(name, err);
    }
  }

  // Rail ------------------------------------------------------------------
  const NAV = [["", "Today"], ["drop", "Drop"], ["papers", "Papers"], ["concepts", "Concepts"], ["challenges", "Challenges"],
    ["contradictions", "Contradictions"], ["traverse", "Traverse"], ["ask", "Ask"], ["review", "Review"]];
  function renderRail() {
    const top = (S.path || "").split("/")[0];
    const items = navItems();
    const cur = top === "x" ? items.map(([p]) => p).filter((p) => S.path === p || S.path.startsWith(`${p}/`)).sort((a, b) => b.length - a.length)[0]
      : { paper: "papers", concept: "concepts", challenge: "challenges" }[top] ?? top;
    const ov = S.overview;
    const c = ov?.counts || {};
    const busy = S.job && !S.job.done;
    const theme = localStorage.getItem("acadus-theme") || "auto";
    const badge = (p) => p === "review" && c.proposals ? `<span class="badge">${c.proposals}</span>`
      : p === "drop" && busy ? `<span class="badge">RUN</span>` : "";
    rail.innerHTML = `
      <a class="brand" href="#/"><span class="word">Acadus<span>.</span></span><span class="kbname">${esc(ov?.kb.name || "")}</span></a>
      ${HOSTED ? hostedRail() : ""}
      <button class="searchbox" data-action="palette"><span>Search</span><kbd>/</kbd></button>
      <div class="navs">${items.map(([p, w], i) => `<a class="nav" href="#/${esc(p)}"${cur === p ? ' aria-current="page"' : ""}>
        <span class="n">${String(i + 1).padStart(2, "0")}</span><span class="w">${esc(w)}</span>${badge(p)}</a>`).join("")}</div>
      <div class="rail-foot">
        <div class="${busy ? "busy" : "ok"}">${busy ? "sync running" : ov?.kb.provider && ov.kb.provider !== "claude-cli" ? `${esc(ov.kb.provider)} ready` : `claude ${esc(ov?.kb.claude || "")} ready`}</div>
        <div>${esc(ov?.kb.model || "")} via ${ov?.kb.provider && ov.kb.provider !== "claude-cli" ? esc(ov.kb.provider) : "claude -p"}</div>
        <div>${esc(ov?.kb.root || "")}</div>
        <div><button data-action="theme">theme: ${theme}</button></div>
      </div>`;
    phone?.shell(phoneShell(items, cur, { proposals: c.proposals, busy, theme, name: ov?.kb.name || "" }));
  }
  // The same entries on a phone: four tabs, the rest in the menu with a line on what each is for.
  const PHONE_NOTES = { challenges: "What the papers leave open", contradictions: "Claims that disagree", traverse: "Follow the links between records",
    drop: "PDFs, DOIs, arXiv ids or links", review: "Changes that wait for your decision" };
  const PARENTS = { paper: ["papers", "Papers"], concept: ["concepts", "Concepts"], challenge: ["challenges", "Challenges"], traverse: ["traverse", "Traverse"] };
  function phoneShell(items, cur, { proposals, busy, theme, name }) {
    const tabs = [["", "Today", "today"], ["papers", "Papers", "papers"], ["concepts", "Concepts", "concepts"], ["ask", "Ask", "ask"]];
    const [top, sub] = (S.path || "").split(/\/(.*)/s);
    const parent = sub && (top === "x" ? ["", "Today"] : PARENTS[top]);
    const entry = ([path, label]) => ({ href: `#/${path}`, label: path === "drop" ? "Add papers" : label, note: PHONE_NOTES[path], current: cur === path,
      count: path === "review" ? proposals : path === "drop" && busy ? "running" : "" });
    const rest = items.filter(([p]) => !tabs.some(([t]) => t === p) && (p !== "drop" || can("contributor")));
    const kbs = S.me?.kbs || [];
    const groups = [{ items: rest.map(entry) }];
    if (HOSTED) {
      groups.push({ title: "Knowledge bases", items: [...kbs.map((k) => ({ href: `/kb/${enc(k.slug)}/`, label: k.name, note: k.role, current: k.slug === HOSTED })), { href: "/", label: "All knowledge bases" }] });
      groups.push({ title: "Account", items: [{ href: "/#/tokens", label: "My tokens" }, { href: `/#/ledger${can("maintainer") ? `?kb=${enc(HOSTED)}` : ""}`, label: "Ledger" },
        ...(S.me?.admin ? [{ href: "/#/admin/users", label: "Admin" }] : [])], html: `<p>${esc(S.me?.email || "")}, ${esc(S.info?.role || "")}</p>` });
    }
    groups.push({ html: `<button class="ph-row ph-link" data-action="theme"><span>Theme</span><span>${esc(theme)}</span></button>` });
    return { name: rest.find(([p]) => p === cur)?.[1].replace(/^Drop$/, "Add papers") || name, search: true, back: parent ? { href: `#/${parent[0]}`, label: "Back" } : null, badge: busy ? "running" : proposals || "",
      tabs: tabs.map(([p, label, icon]) => ({ href: `#/${p}`, label, icon, current: cur === p })), groups };
  }
  function hostedRail() {
    const kbs = S.me?.kbs || [];
    return `<details class="kbswitch"><summary>Switch knowledge base</summary>
      ${kbs.map((k) => `<a href="/kb/${enc(k.slug)}/"${k.slug === HOSTED ? ' aria-current="page"' : ""}><span>${esc(k.name)}</span><span class="loc">${esc(k.role)}</span></a>`).join("")}
      <a href="/">All knowledge bases</a></details>
      <div class="whoami"><span>${esc(S.me?.email || "")}</span><span class="tag ${["owner", "maintainer"].includes(S.info?.role) ? "fill" : "ghost"}">${esc(S.info?.role || "")}</span>
        <a class="loc" href="/#/tokens">my tokens</a> <a class="loc" href="/#/ledger${can("maintainer") ? `?kb=${enc(HOSTED)}` : ""}">ledger</a>${S.me?.admin ? ` <a class="loc" href="/#/admin/users">admin</a>` : ""}</div>`;
  }
  async function hostedInit() {
    const [me, info] = await Promise.all([api.me(), api.info()]);
    S.me = me;
    S.info = info;
    api.setCsrf(me.csrf_token);
    document.body.dataset.role = info.role;
  }
  async function refreshMeta() {
    const [ov, nodes] = await Promise.all([api.overview(), api.nodes()]);
    S.overview = ov;
    S.localNodes = new Map(nodes.map((n) => [n.id, n]));
    if (!S.layer) S.nodes = S.localNodes;
    renderRail();
  }

  // Today -------------------------------------------------------------------
  async function viewToday() {
    const [ov, queue, chs, contra, props, reading] = await Promise.all([
      api.overview(), api.queue(6), api.challenges(), api.contradictions(), api.proposals(), api.papers({ status: "reading" })]);
    const c = ov.counts;
    const last = ov.runs[0];
    const stat = (href, num, what, sub = "", hot = false) =>
      `<a class="stat${hot ? " hot" : ""}" href="${href}"><span class="num">${num}</span><span class="what">${what}</span><span class="sub">${sub}</span></a>`;
    const moving = [...chs].filter((x) => x.last_moved_by).sort((a, b) => b.last_moved_by.date.localeCompare(a.last_moved_by.date)).slice(0, 5);
    return `
      <header class="masthead">
        <div class="eyebrow"><b class="tech">acadus-kb ${esc(ov.kb.version)}</b><span class="tech">${esc(ov.kb.root)}</span><span>last sync ${last ? ago(last.at) : "never"}</span></div>
        <h1 class="mega">${esc(ov.kb.name)}</h1>
      </header>
      <div class="stats">
        ${stat("#/papers", c.papers, "Papers", `${c.unread} unread, ${c.reading} reading`)}
        ${stat("#/concepts", c.concepts, "Concepts", `${c.pending} pending`)}
        ${stat("#/challenges", c.challenges, "Challenges", `${c.open} open`)}
        ${stat("#/contradictions", c.contradictions, "Contradictions", "claim pairs", c.contradictions > 0)}
        ${stat("#/review", c.proposals, "To review", "proposals", c.proposals > 0)}
      </div>
      <div class="grid">
        <section class="section c-7" data-part="next">
          ${sectionHead("Read next", `<a class="link-arrow" href="#/papers?status=unread">all unread</a>`)}
          ${queue.map((q, i) => `
            <div class="queue-item${q.in_kb ? "" : " ext"}">
              <div class="rank">${i + 1}</div>
              <div>
                ${q.in_kb ? `<a class="t" href="${href(q.id, "paper", q.layer)}" data-peek="${esc(q.id)}">${esc(q.title)}</a>`
                  : `<span class="t">${esc(q.title)}</span>`}
                <div class="why">${q.in_kb ? layerTag(q.layer) + " " : `<span class="tag ghost">not in kb</span> `}${esc(q.year)}: ${esc(q.why)}
                  ${q.in_kb ? "" : ` <button class="copy" data-action="stage-doi" data-doi="${esc(q.id.slice(4))}" data-title="${esc(q.title)}">add it</button>`}</div>
              </div>
            </div>`).join("")}
        </section>
        <div class="c-5">
          <section class="section" data-part="desk">
            ${sectionHead("On your desk", plural(reading.length, "paper"))}
            ${reading.map((p) => `<div class="move"><div class="d">${rd("reading")} since<br>${fmtDate(p.reading.added_at)}</div>
              <div><a class="t" href="${href(p.id, "paper", p.layer)}">${esc(p.title)}</a><div class="by">${layerTag(p.layer)} ${esc(authorsShort(p.authors))}, ${esc(p.venue)}</div></div></div>`).join("")
              || `<p class="empty">Nothing marked as reading.</p>`}
          </section>
          <section class="section" data-part="moving" data-fold="closed">
            ${sectionHead("Challenges moving", `<a class="link-arrow" href="#/challenges">board</a>`)}
            ${moving.map((x) => `<div class="move"><div class="d">${fmtDate(x.last_moved_by.date)}</div>
              <div><a class="t" href="${href(x.slug, "challenge")}">${esc(x.label)}</a>
              <div class="by">${statusTag(x.status)} ${esc(human(x.last_moved_by.stance))} by ${link(x.last_moved_by.paper_id, paperShort(x.last_moved_by.paper_id))}</div></div></div>`).join("")}
          </section>
          <section class="section" data-part="needs">
            ${sectionHead("Needs you", `<a class="link-arrow" href="#/review">review</a>`)}
            ${c.attention ? `<div class="move"><div class="d">text</div><div><a class="t" href="#/papers?text=attention">${plural(c.attention, "paper")} without full text</a>
              <div class="by">retry them, or give each a PDF, a DOI, or its text</div></div></div>` : ""}
            ${c.ready ? `<div class="move"><div class="d">vocabulary</div><div><a class="t" href="#/concepts">${plural(c.ready, "candidate")} at the promotion threshold</a>
              <div class="by">enough papers, missing a definition, a parent, or your review</div></div></div>` : ""}
            ${props.open.map((p) => `<div class="move"><div class="d">${esc(human(p.kind))}</div><div><a class="t" href="#/review">${esc(p.summary)}</a>
              <div class="by">filed by ${esc(p.created_by)}, ${ago(p.created_at)}</div></div></div>`).join("") || (c.attention || c.ready ? "" : `<p class="empty">Nothing waiting.</p>`)}
          </section>
        </div>
      </div>
      <div class="dropstrip">
        <div class="desk-only"><div class="big">Drop PDFs anywhere</div><div class="loc" style="margin-top:10px">or press <kbd>/</kbd> to search, <kbd>2</kbd> for the drop page</div></div>
        <a class="btn primary" href="#/drop">Add papers</a>
      </div>
      ${contra.length ? `<section class="section" data-part="contra" data-fold="closed">${sectionHead("Latest disagreement", `<a class="link-arrow" href="#/contradictions">all ${contra.length}</a>`)}${vsHtml(contra[contra.length - 1])}</section>` : ""}`;
  }

  // Papers -------------------------------------------------------------------
  async function viewPapers(_, params) {
    const status = params.get("status");
    const text = params.get("text");
    const layer = params.get("layer");
    const sort = params.get("sort") || "added";
    const ov0 = S.overview;
    const ups = ov0?.upstreams || [];
    const [rows, all, ov, every] = await Promise.all([api.papers({ status, sort, text, layer }), api.papers({ layer }), api.overview(),
      ups.length ? api.papers() : Promise.resolve([])]);
    const count = (s) => all.filter((p) => !s || p.reading.status === s).length;
    const thin = (p) => ["abstract-only", "failed"].includes(p.extraction.status);
    const tcount = (t) => all.filter((p) => !t || (t === "attention" ? thin(p) : p.extraction.status === t)).length;
    const q = (o) => { const p = new URLSearchParams({ ...(status ? { status } : {}), ...(text ? { text } : {}), ...(layer ? { layer } : {}), sort, ...o }); for (const [k, v] of [...p]) if (!v) p.delete(k); return `#/papers?${p}`; };
    const nThin = tcount("attention");
    const nIn = (name) => every.filter((p) => p.layer === name).length;
    return `
      <div class="eyebrow"><b>Papers</b><span>papers/*.md</span>${ups.length ? `<span>${plural(ups.length, "upstream")}</span>` : ""}</div>
      <h1 class="title">${text === "attention" ? "Without full text" : status ? `${esc(status[0].toUpperCase() + status.slice(1))} papers` : "Every paper"}</h1>
      ${ov.upstreams_error ? `<div class="banner"><p><b>Subscriptions are misconfigured.</b> ${esc(ov.upstreams_error)}</p></div>` : ""}
      ${ups.length ? subscriptionsHtml(ov.upstreams || ups) : ""}
      ${ups.length ? `<div class="filters layers">
        <span class="label muted">Layer</span>
        <a class="opt" href="${q({ layer: "" })}" aria-pressed="${!layer}">All <span class="mono">${every.length}</span></a>
        ${["local", ...ups.map((u) => u.name)].map((n) => `<a class="opt" href="${q({ layer: n })}" aria-pressed="${layer === n}">${esc(n)} <span class="mono">${nIn(n)}</span></a>`).join("")}
      </div>` : ""}
      <div data-fold="closed"><div class="ph-head phone-only"><h2>Filter and sort<small>${esc([plural(rows.length, "paper"), status, text, layer].filter(Boolean).join(", "))}, by ${esc(sort === "added" ? "date added" : sort)}</small></h2></div>
      <div class="filters">
        ${[null, ...READING].map((s) => `<a class="opt" href="${q({ status: s || "" })}" aria-pressed="${status === s}">${s || "All"} <span class="mono">${count(s)}</span></a>`).join("")}
        <span class="sep"></span>
        <span class="label muted">Sort</span>
        ${["added", "year", "title"].map((s) => `<a class="opt" href="${q({ sort: s })}" aria-pressed="${sort === s}">${s}</a>`).join("")}
      </div>
      <div class="filters">
        <span class="label muted">Text</span>
        ${[null, "full", "abstract-only", "failed", "pending"].filter((t) => !t || tcount(t)).map((t) => `<a class="opt" href="${q({ text: t || "" })}" aria-pressed="${text === t || (!t && !text)}">${t || "All"} <span class="mono">${tcount(t)}</span></a>`).join("")}
        ${nThin ? `<a class="opt" href="${q({ text: "attention" })}" aria-pressed="${text === "attention"}">needs attention <span class="mono">${nThin}</span></a>` : ""}
      </div></div>
      ${nThin && ["attention", "abstract-only", "failed"].includes(text) ? `<div class="banner"><p><b>${plural(nThin, "paper")} without full text.</b>
        Retrying runs the acquire ladder again for all of them; each paper that gains text is carded again, about ${usd(ov.kb.card_usd)} each
        (up to ${usd(nThin * ov.kb.card_usd)}). Or open a paper to give it a PDF, a DOI, or its text.</p>
        <button class="btn small signal" data-action="retry-failed">Retry all</button></div><div id="task-retry">${taskHtml(S.tasks.retry)}</div>` : ""}
      <div class="plist">
        ${rows.map((p) => `
          <div class="prow">
            ${rd(p.reading.status)}
            <span class="yr">${esc(p.year)}</span>
            <div><a class="t" href="${href(p.id, "paper", p.layer || null)}">${esc(p.title)}</a>
              <div class="a">${[layerTag(p.layer), `<span class="desk-only">${esc(p.authors.join(", "))}</span><span class="phone-only">${esc([authorsShort(p.authors), p.year].filter(Boolean).join(", "))}</span>`, p.venue ? `<em>${esc(p.venue)}</em>` : ""].filter(Boolean).join(" ")}
              ${p.extraction.status !== "full" ? ` <span class="tag ${thin(p) ? "signal" : "ghost"}">${esc(p.extraction.status)}</span>` : ""}
              ${p.extraction.source && !["abstract-only", "none"].includes(p.extraction.source) ? ` <span class="loc">via ${esc(p.extraction.source)}</span>` : ""}
              ${alsoIn(p)}</div></div>
            <div class="cs">${p.concepts.map((s) => `<a class="tag ghost" href="${href(s, "concept", p.layer || null)}">${esc(S.layer || (p.layer && p.layer !== "local") ? human(s) : labelOf(s))}</a>`).join("")}</div>
            <span class="added">${fmtDate(p.reading.added_at)}</span>
          </div>`).join("") || `<p class="empty" style="padding:20px 0">No papers with this status.</p>`}
      </div>`;
  }

  // Subscriptions: each upstream, when it was last pulled, and a button that pulls it.
  function subscriptionsHtml(ups) {
    return `<section class="subs" aria-label="Subscriptions">
      <div class="subs-head"><span class="label">Subscriptions</span>
        <button class="btn small" data-action="pull" data-name="">Pull all</button></div>
      ${ups.map((u) => `<div class="sub-row">
        <span><span class="tag fill">${esc(u.name)}</span></span>
        <span class="loc origin">${esc(u.source)}</span>
        <span class="when">${u.hosted ? "read in place by the server" : u.pulled ? `pulled ${ago(u.pulled_at)}, ${plural(u.papers ?? 0, "paper")}` : "never pulled"}
          ${u.stale ? `<span class="tag signal" title="${esc(u.stale_reason || "")}">access lost ${fmtDate(u.stale_since)}</span>` : ""}
          ${u.last_error && !u.stale ? `<span class="tag ghost" title="${esc(u.last_error)}">last pull failed</span>` : ""}</span>
        ${u.hosted ? "" : `<button class="btn small" data-action="pull" data-name="${esc(u.name)}">Pull</button>`}
      </div>`).join("")}
      <div id="task-pull">${taskHtml(S.tasks.pull)}</div>
    </section>`;
  }

  // Paper ----------------------------------------------------------------------
  async function viewPaper([raw], params) {
    const id = decodeURIComponent(raw);
    const layer = S.layer;
    const [rec, nb] = await Promise.all([api.get(id, { layer }), api.neighbors(id, { layer })]);
    const fm = rec.frontmatter, s = rec.sections;
    const src = !layer && (fm.extraction || {}).status !== "full" ? await api.source(id).catch(() => null) : null;
    const near = !layer && (fm.extraction || {}).status === "full" && !((fm.extraction || {}).stages || {}).card ? await api.nearHits(id).catch(() => null) : null;
    const claimNb = await Promise.all(fm.claims.map((c) => api.neighbors(c.id, { layer }).catch(() => ({ edges: [] }))));
    const here = rec.layer && rec.layer !== "local" ? rec.layer : null;
    const localTwin = (rec.also_in || []).find((a) => a.layer === "local");
    const typedIn = nb.edges.filter((e) => e.direction === "in" && S.nodes.get(e.src)?.kind === "paper" && e.relation !== "cites");
    const citedBy = nb.edges.filter((e) => e.direction === "in" && e.relation === "cites");
    const ext = fm.extraction || {};
    const edgeRow = (rel, target, ev, loc, extra = "") => `<div class="edge"><span class="rel">${esc(human(rel))}</span>${link(target, undefined, "l")}${extra}
      ${ev ? `<div class="ev">${quote(ev, loc)}</div>` : ""}</div>`;
    return {
      html: `
      <header class="record-head">
        <div class="eyebrow"><b>Paper</b>${layerTag(rec.layer)}<button class="copy" data-action="copy" data-text="${esc(id)}" title="Copy id">${esc(id)}</button>
          <span class="tech">${esc(ext.text_source && ext.text_source !== "none" ? ext.text_source : "")}</span>${ext.status && ext.status !== "full" ? `<span class="tag signal">${esc(ext.status)}</span>` : ""}
          ${fm.human_reviewed ? `<span class="tag fill">human reviewed</span>` : ""}</div>
        <h1 class="title wide">${esc(fm.title)}</h1>
        <div class="byline">${esc(fm.authors.join(", "))}</div>
        <div class="venue">${esc([fm.venue, String(fm.venue || "").includes(String(fm.year)) ? null : fm.year].filter(Boolean).join(", "))}${fm.cited_by_count_external ? `<span class="loc" style="margin-left:12px">cited ${fm.cited_by_count_external} times outside this kb</span>` : ""}</div>
        ${attribution(fm)}
        <div class="actions">
          <div class="seg" role="group" aria-label="Reading status">${READING.map((r) => `<button data-action="mark" data-id="${esc(id)}" data-layer="${esc(here || "")}" data-status="${r}" aria-pressed="${(fm.reading || {}).status === r}">${rd(r)}${r}</button>`).join("")}</div>
          ${here ? (localTwin ? `<a class="btn" href="${href(localTwin.id, "paper", null)}">In my KB</a>`
            : `<button class="btn primary" data-action="copy-in" data-ref="${esc(here)}:${esc(id)}">Copy into my KB</button>`) : ""}
          <a class="btn" href="#/ask?about=${enc(id)}">Ask about it</a>
          <a class="btn" href="#/traverse/${enc(id)}">Traverse</a>
          ${fm.url ? `<a class="btn" href="${esc(fm.url)}" target="_blank" rel="noopener">Source ↗</a>` : ""}
        </div>
        <div id="task-copy-slot"></div>
      </header>
      <div class="two">
        <div>
          ${src ? sourceHtml(src) : ""}
          ${near ? nearPanel(near, id) : ""}
          ${fm.delta ? deltaHtml(fm.delta) : ""}
          <div class="prose-block"><h3>Summary</h3><div class="lede">${prose(s.Summary)}</div></div>
          <div class="prose-block prose" data-fold="closed"><h3>Method</h3>${prose(s.Method)}</div>
          <div class="prose-block prose" data-fold="closed"><h3>Limitations, as stated by the authors</h3>${prose(s["Limitations (as stated by the authors)"])}</div>
          <div class="prose-block prose" data-fold="closed"><h3>Conclusions</h3>${prose(s.Conclusions)}</div>
          <section class="section" data-fold="open">
            ${sectionHead("Claims", `${fm.claims.length}, each with its quote`)}
            ${fm.claims.map((c, i) => {
              const links = claimNb[i].edges;
              return `<div class="claim" id="claim-${esc(c.id.split("#")[1])}">
                <div class="cn">#${esc(c.id.split("#")[1].slice(1))}</div>
                <div><p class="ct">${esc(c.text)}</p>
                  <div class="row-meta"><span class="tag">${esc(c.kind)}</span><span class="tag ghost">${esc(human(c.strength))}</span></div>
                  <div class="ev" style="margin-top:10px">${quote(c.evidence, c.location)}</div>
                  ${links.length ? `<div class="links">${links.map((e) => {
                    const other = e.direction === "out" ? e.dst : e.src;
                    return `<div><span class="rel">${e.direction === "out" ? "" : "← "}${esc(human(e.relation))}${e.direction === "out" ? " →" : ""}</span>${link(other, `${paperShort(other.split("#")[0])}: ${trunc(labelOf(other), 90)}`)}</div>`;
                  }).join("")}</div>` : ""}
                </div></div>`;
            }).join("") || `<p class="empty">No claims extracted.</p>`}
          </section>
          ${HOSTED && !here ? hostedNotes(id, rec) : `<section class="section">
            ${here ? sectionHead("Team notes", `written in ${esc(here)}`) : sectionHead("Notes", "human-owned, never rewritten")}
            ${s.Notes && s.Notes.trim() ? `<div class="notes">${md(s.Notes)}</div>`
              : here ? `<p class="empty">${esc(here)} has no notes on this paper.</p>`
              : `<p class="empty">No notes yet. Write them under <code>## Notes</code> in <code>${esc(rec.path)}</code>; the pipeline never touches that section.</p>`}
          </section>
          ${here ? `<section class="section">
            ${sectionHead("Your notes", "kept in your own overlay, never sent upstream")}
            ${(rec.personal_notes || "").trim() ? `<div class="notes">${md(rec.personal_notes)}</div>`
              : `<p class="empty">No notes yet. Write them in <code>overlay/notes/${esc(here)}/${esc(id)}.md</code>.</p>`}
          </section>` : ""}`}
        </div>
        <aside class="side">
          ${(rec.also_in || []).length ? `<section class="section" data-fold="closed">${sectionHead("Also in", rec.also_in.length, true)}
            ${rec.also_in.map((a) => `<div class="edge"><span class="rel">${layerTag(a.layer)}</span><a class="l" href="${href(a.id, "paper", a.layer)}">${esc(a.id)}</a></div>`).join("")}
            <p class="empty small">The same work, matched by DOI or arXiv id.</p></section>` : ""}
          <section class="section" data-fold="closed">${sectionHead("Concepts", fm.concepts.length, true)}
            ${fm.concepts.map((c) => edgeRow(c.relation, c.slug, c.evidence, c.location)).join("") || `<p class="empty">None linked.</p>`}</section>
          <section class="section" data-fold="closed">${sectionHead("Challenges", fm.challenges.length, true)}
            ${fm.challenges.map((c) => edgeRow(c.stance, c.slug, c.evidence, c.location, ` ${statusTag(S.nodes.get(c.slug)?.status || "")}`)).join("") || `<p class="empty">None linked.</p>`}</section>
          <section class="section" data-fold="closed">${sectionHead("Related in this kb", fm.related_work.length + typedIn.length, true)}
            ${fm.related_work.map((r) => edgeRow(`${r.relation} →`, r.paper_id, r.evidence, r.location)).join("")}
            ${typedIn.map((e) => edgeRow(`← ${e.relation}`, e.src, e.evidence, e.location)).join("")}
            ${fm.related_work.length + typedIn.length ? "" : `<p class="empty">No typed links yet.</p>`}
            ${fm.cites.length ? `<div class="edge"><span class="rel">cites</span>${fm.cites.map((p) => link(p, paperShort(p))).join(", ")}</div>` : ""}
            ${citedBy.length ? `<div class="edge"><span class="rel">cited by</span>${citedBy.map((e) => link(e.src, paperShort(e.src))).join(", ")}</div>` : ""}
          </section>
          <section class="section" data-fold="closed">${sectionHead("Neighbourhood", `<a class="link-arrow" href="#/traverse/${enc(id)}">traverse</a>`, true)}${ego(id, nb)}</section>
        </aside>
      </div>`,
      mount() {
        const f = $("#heal-file");
        if (f) f.addEventListener("change", async () => {
          const file = f.files[0];
          f.value = "";
          if (!file) return;
          try {
            const up = await api.healUpload(file);
            heal(id, "pdf", up.path, `Upload ${file.name}`);
          } catch (e) { toast(`Could not upload ${file.name}: ${e.message}`); }
        });
        const c = params.get("claim");
        const el = c && document.getElementById(`claim-${c}`);
        if (el) { el.classList.add("hl"); el.scrollIntoView({ block: "center" }); }
      },
    };
  }

  // On the org server: a shared KB's ## Notes are team notes (maintainers edit them); each reader also has notes only they see.
  // In a hosted personal KB the notes are the owner's.
  function notesBlock(kind, id, title, sub, text, editable, empty) {
    return `<section class="section notes-block" data-notes="${kind}">
      ${sectionHead(title, `${esc(sub)}${editable ? ` <button class="link-arrow" data-action="edit-notes" data-kind="${kind}">edit</button>` : ""}`)}
      <div class="notes-view">${text && text.trim() ? `<div class="notes">${md(text)}</div>` : `<p class="empty">${esc(empty)}</p>`}</div>
      ${editable ? `<div class="paste notes-edit" hidden><textarea rows="6" aria-label="${esc(title)}">${esc((text || "").trim())}</textarea>
        <button class="btn" data-action="save-notes" data-kind="${kind}" data-id="${esc(id)}">Save</button></div>` : ""}
    </section>`;
  }
  function hostedNotes(id, rec) {
    const team = rec.sections.Notes || "";
    if (rec.personal_notes === undefined) return notesBlock("mine", id, "Notes", "yours, in your personal knowledge base", team, true, "No notes yet.");
    return notesBlock("team", id, "Team notes", "every reader sees these", team, can("maintainer"), "No team notes yet.")
      + notesBlock("mine", id, "My notes", "only you see these", rec.personal_notes, true, "Nothing yet. Notes here stay private to you.");
  }

  const SOURCE_WHY = {
    "abstract-only": "Only the abstract was found, so this card rests on the abstract alone and its claims and links are thin.",
    failed: "No text was found for this paper, so nothing has been extracted from it.",
    pending: "The text has not been fetched yet; the next sync tries.",
  };
  function sourceHtml(src) {
    const tried = (src.log?.attempts || []);
    const ids = src.ids || {};
    return `<section class="section source-panel">
      ${sectionHead("Source", `${esc(src.status || "pending")}${src.source && src.source !== "none" ? ` via ${esc(src.source)}` : ""}`)}
      <p class="lede">${esc(SOURCE_WHY[src.status] || "")}</p>
      ${tried.length ? `<table class="table tried"><thead><tr><th>Tried</th><th>Outcome</th><th>Detail</th></tr></thead><tbody>
        ${tried.map((a) => `<tr><td class="mono">${esc(a.source)}</td><td><span class="tag ${a.outcome === "ok" ? "fill" : a.outcome === "failed" ? "signal" : "ghost"}">${esc(a.outcome)}</span></td>
          <td class="ev">${esc(a.detail || "")}</td></tr>`).join("")}</tbody></table>
        <div class="loc" style="margin-top:8px">last tried ${ago(src.log.at)}</div>` : `<p class="empty">No attempt log yet; the next retry records what each source returned.</p>`}
      ${src.human_reviewed ? `<p class="empty">This record is human reviewed, so the pipeline may not change it. Set <code>human_reviewed: false</code> to heal it.</p>` : `
      <div class="heal">
        <div class="heal-row">
          <button class="btn" data-action="heal" data-mode="retry" data-id="${esc(src.paper_id)}">Retry the ladder</button>
          <label class="btn">Upload the PDF<input type="file" id="heal-file" accept=".pdf" hidden></label>
          <span class="loc">a new text re-runs this paper's card, about ${usd(src.estimate_usd)}</span>
        </div>
        <div class="paste heal-id">
          <select id="heal-kind" aria-label="Identifier kind"><option value="doi">DOI</option><option value="arxiv">arXiv</option><option value="url">PDF URL</option></select>
          <input id="heal-value" placeholder="${esc(ids.doi ? `DOI ${ids.doi} is set; try an arXiv id or a PDF URL` : "10.1145/... or 2401.01234 or https://.../paper.pdf")}" autocomplete="off">
          <button class="btn" data-action="heal" data-mode="id" data-id="${esc(src.paper_id)}">Set and retry</button>
        </div>
        <div class="paste">
          <textarea id="heal-text" rows="3" placeholder="or paste the paper's full text"></textarea>
          <button class="btn" data-action="heal" data-mode="text" data-id="${esc(src.paper_id)}">Use this text</button>
        </div>
      </div>`}
      <div id="task-heal">${taskHtml(S.tasks.heal)}</div>
    </section>`;
  }
  function heal(id, action, value, title) {
    runTask("heal", title, (on) => api.heal({ paper_id: id, action, value }, on), (done) => {
      const sm = done?.summary || {};
      if (sm.duplicate_of) toast(`Not healed: the source belongs to ${sm.duplicate_of}. A merge proposal is in Review.`);
      else if (sm.merged_into) { toast(`Its text matched ${sm.merged_into}; merged into it.`); location.hash = href(sm.merged_into, "paper"); }
      else if (done?.status === "success") { toast(sm.text ? `Text is now ${sm.text.status} via ${sm.text.source}` : "Healed"); setTimeout(route, 600); }
    });
  }

  function deltaHtml(d) {
    const cites = (p) => [...(p.papers || []).map((x) => link(x, paperShort(x), "wl cite-chip")),
      ...(p.claims || []).map((c) => link(c, `${paperShort(c.split("#")[0])} #${c.split("#")[1]}`, "wl cite-chip"))].join(" ");
    const list = (key, title) => (d[key] || []).length ? `<div class="dcol"><h4>${title}</h4>${d[key].map((p) => `<div class="dpoint">
        ${p.relation ? `<span class="tag${p.relation === "disagrees" ? " signal" : p.relation === "first" ? " fill" : ""}">${esc(p.relation)}</span> ` : ""}
        <span>${inline(p.text)}</span> ${cites(p)}</div>`).join("")}</div>` : "";
    return `<section class="delta">
      <div class="section-head"><h2>What's new here</h2><span class="count">against ${plural((d.compared || []).length, "paper")} already in the kb</span></div>
      ${d.headline ? `<p class="dhead">${inline(d.headline)}</p>` : ""}
      <div class="dgrid">${list("method", "How the method differs")}${list("results", "How the results compare")}
        ${list("takeaways", "Takeaways")}${list("already_known", "Already in the kb")}</div>
      <div class="loc" style="margin-top:12px">compared with ${(d.compared || []).map((x) => link(x, paperShort(x))).join(", ")}</div>
    </section>`;
  }

  // Near hits ----------------------------------------------------------------
  // A cached card for another text of what looks like the same work. The same block serves the Drop page's plan,
  // a paper's Source panel, and the Review page; `h` is a hit from the plan or the `near` of a reuse-card proposal.
  function nearWords(h, adding) {
    const v = h.versions || {};
    if (h.relation === "arxiv-version") {
      if (v.cached && v.local) return adding ? `arXiv ${v.cached}, you are adding ${v.local}` : `arXiv ${v.cached} cached, this paper is ${v.local}`;
      if (v.cached) return adding ? `arXiv ${v.cached}, you are adding another version` : `arXiv ${v.cached} cached, this is another version`;
      return "another version of the same arXiv paper";
    }
    if (h.relation === "preprint-published") return h.direction === "published" ? "journal version of this preprint" : "preprint of this journal paper";
    if (h.relation === "same-work-different-text") return "same work, different text";
    if (h.relation === "similar-text") return "similar text";
    if (h.relation === "text-changed") return "this paper's text changed";
    return human(h.relation || "near hit");
  }
  const pct = (x) => `${Math.round(x * 100)} percent`;
  function nearFacts(h, adding) {
    const mine = h.relation === "text-changed" ? "the new text" : adding ? "your text" : "this paper's text";
    const rows = [];
    if (h.relation !== "text-changed" || h.jaccard != null) {
      rows.push(["Text", h.jaccard != null ? `${pct(h.jaccard)} alike (a MinHash estimate of the Jaccard similarity, ${h.jaccard.toFixed(2)})`
        : h.survival_note === "after acquire" ? "compared once the text is fetched" : "not compared"]);
    }
    if (h.survival != null) {
      rows.push(["Quotes", `${h.quotes_found} of ${h.quotes_total} quotes found in ${mine} (${pct(h.survival)})`, h.survival < 0.9 ? "warn" : ""]);
    } else if (h.survival_note) {
      rows.push(["Quotes", h.survival_note === "after acquire" ? `checked once the text is fetched, against ${mine}` : h.survival_note]);
    }
    if (h.relation !== "text-changed") {
      const sim = h.title_similarity;
      rows.push(["Title", sim == null ? "not compared" : sim >= 0.995 ? "the same title" : `${pct(sim)} alike; see the two titles above`, sim != null && sim < 0.9 ? "warn" : ""]);
      if (h.year_diff != null) rows.push(["Year", h.year_diff ? `the years differ by ${h.year_diff}` : "the same year", h.year_diff > 1 ? "warn" : ""]);
    }
    const c = h.cached || {};
    if (c.producer) rows.push([h.relation === "text-changed" ? "Card" : "Carded by", `${esc(c.producer)}${c.model ? ` with ${esc(c.model)}` : ""}${c.created_at ? `, ${ago(c.created_at)}` : ""}`, "raw"]);
    if (h.saving_usd) rows.push(["Saves", `about ${usd(h.saving_usd)} at the card's cost`]);
    return `<dl class="nh-facts">${rows.map(([k, v, cls]) => `<dt>${esc(k)}</dt><dd${cls && cls !== "raw" ? ` class="${cls}"` : ""}>${cls === "raw" ? v : esc(v)}</dd>`).join("")}</dl>`;
  }
  const whoBy = (c = {}) => [authorsShort(c.authors || []), c.venue, c.year].filter(Boolean).join(", ");
  function nearHtml(h, { adding = false, mine = null } = {}) {
    const c = h.cached || {}, l = h.local || {};
    const mineTitle = mine || l.title;
    return `<div class="why"><span class="tag signal">${esc(h.relation === "text-changed" ? "text changed" : human(h.relation))}</span>
        <span class="words">${esc(nearWords(h, adding))}</span></div>
      ${h.relation === "text-changed" ? "" : `<div class="nh-pair">
        <div><span class="label">The cached card</span><div class="t">${esc(c.title || "")}</div><div class="loc">${esc(whoBy(c))}</div></div>
        <div><span class="label">${adding ? "What you are adding" : "This paper"}</span><div class="t">${esc(mineTitle || "")}</div><div class="loc">${esc([l.year].filter(Boolean).join(", "))}</div></div>
      </div>`}
      ${nearFacts(h, adding)}`;
  }
  // The three answers. `value` is what a button carries; reuse and fresh map onto approving and rejecting the reuse-card proposal.
  const NEAR_OPTIONS = [["reuse", "Reuse this card"], ["fresh", "Card it fresh"], ["different", "Different paper"]];
  const NEAR_HINT = {
    reuse: "The card is copied; quotes that are not in your text are dropped. No model call.",
    fresh: "A model cards your text on the sync. You pay for it once; later papers can reuse it.",
    different: "Same as fresh, and the record says these are different papers.",
  };
  function nearPanel(near, id) {
    const hits = (near.hits || []).slice(0, 3);
    const own = (near.proposals || []).filter((p) => p.patch?.source === "self" && p.patch.near);
    if (!hits.length && !own.length) return "";
    const maint = can("maintainer");
    return `<section class="section near-panel">
      ${sectionHead("A card may already exist", plural(hits.length + own.length, "candidate"))}
      <p class="lede">${near.card === "current" ? "This paper has a card." : "This paper has no card yet. Nothing is paid for until you choose."}
        Another text of what looks like the same work was carded before.</p>
      ${hits.map((h) => `<div class="nearhit">${nearHtml(h)}
        ${h.outcome === "rejected" ? `<p class="hint">You declined this card, so the next sync cards the paper with a model.</p>`
          : h.outcome === "approved" ? `<p class="hint">This card was reused.</p>`
          : maint ? `<div class="row-meta">${NEAR_OPTIONS.map(([v, label], i) => `<button class="btn small${i === 0 ? " primary" : ""}" data-action="near-choice" data-id="${esc(id)}" data-key="${esc(h.key)}" data-choice="${v}" title="${esc(NEAR_HINT[v])}">${label}</button>`).join("")}</div>
            <p class="hint">${h.decision === "reuse" ? "The near_hit policy reuses this card by itself on the next sync, since the quotes are in your text. " : ""}${near.proposals?.length ? "A reuse-card proposal for it is open in Review." : "Choosing files the reuse-card proposal and decides it."}</p>`
          : `<p class="hint">A maintainer of this knowledge base decides whether to reuse it.</p>`}
      </div>`).join("")}
      ${own.map((p) => `<div class="nearhit">${nearHtml(p.patch.near)}<p class="hint">Approve or reject it in <a href="#/review">Review</a>.</p></div>`).join("")}
    </section>`;
  }
  // The Drop page: one block per staged item that has a cached card, with the choice made before anything is paid.
  function nearHitsHtml(hits) {
    const first = new Map();
    for (const h of hits) if (!first.has(h.origin)) first.set(h.origin, { h, more: 0 }); else first.get(h.origin).more++;
    const rows = [...first.values()];
    if (!rows.length) return "";
    return `<section class="section dups near">
      ${sectionHead("A card may already exist", plural(rows.length, "item"), true)}
      ${rows.map(({ h, more }) => {
        const cur = S.nearChoice[h.origin];
        const opt = ([v, label]) => `<button class="opt" data-action="near" data-origin="${esc(h.origin)}" data-value="${v}" aria-pressed="${cur === v}">${label}</button>`;
        const it = S.staged[h.item];
        return `<div class="nearhit">
          ${nearHtml(h, { adding: true, mine: h.local?.title || it?.title })}
          <div class="filters" style="margin:10px 0 0">${NEAR_OPTIONS.map(opt).join("")}</div>
          <p class="hint">${cur ? esc(NEAR_HINT[cur]) : h.decision === "reuse" ? "Without a choice, your near_hit policy reuses it when the quotes are found in the text."
            : "Without a choice the paper waits in Review, and nothing is paid for it until you decide."}${more ? ` ${plural(more, "other cached card")} matched less well.` : ""}</p>
        </div>`;
      }).join("")}
    </section>`;
  }

  // Concepts -----------------------------------------------------------------
  async function viewConcepts() {
    const { concepts, pending, min_papers: minPapers = 2 } = await api.concepts();
    const kids = new Map();
    for (const c of concepts) for (const p of c.parents) (kids.get(p) || kids.set(p, []).get(p)).push(c);
    const max = Math.max(...concepts.map((c) => c.paper_count), 1);
    const rows = [];
    const walk = (c, depth, seen) => {
      if (seen.has(c.slug)) return;
      const sub = (kids.get(c.slug) || []).sort((a, b) => b.paper_count - a.paper_count);
      rows.push(`<div class="tnode${depth ? "" : " root"}" style="--d:${depth}">
        <div><a class="l" href="${href(c.slug, "concept")}">${esc(c.label)}</a>${c.aliases.length && depth ? `<span class="al">also ${esc(c.aliases.join(", "))}</span>` : ""}
        ${depth && c.parents.length > 1 ? `<span class="al">also under ${esc(c.parents.filter((p) => p !== seen.parent).map(labelOf).join(", "))}</span>` : ""}</div>
        ${depth || c.paper_count ? `<div class="bar"><i style="width:${(c.paper_count / max) * 100}%"></i></div><span class="n">${c.paper_count}</span>` : "<span></span><span></span>"}</div>`);
      for (const k of sub) walk(k, depth + 1, Object.assign(new Set([...seen, c.slug]), { parent: c.slug }));
    };
    concepts.filter((c) => !c.parents.length).forEach((r) => { rows.push(`<div class="tgroup" data-fold="closed">`); walk(r, 0, new Set()); rows.push("</div>"); });
    return `
      <div class="eyebrow"><b>Concepts</b><span>registry/concepts.json</span><span>${plural(concepts.length, "concept")}, ${pending.length} pending</span></div>
      <h1 class="title">The vocabulary</h1>
      <p class="lede">Every concept a paper links to, arranged by <em>parent of</em>. <span class="desk-only">Bars count distinct papers.</span></p>
      <div class="section tree">${rows.join("")}</div>
      ${pendingHtml(pending, minPapers)}`;
  }

  const BELOW_SHOWN = 120;
  const COMPLETABLE = ["needs a definition", "needs a parent", "needs a statement", "needs a scope concept in the registry"];
  function pendingHtml(pending, minPapers) {
    const ready = pending.filter((p) => p.ready), below = pending.filter((p) => !p.ready);
    const papersCell = (p) => `${p.papers.slice(0, 4).map((x) => link(x, paperShort(x))).join(", ")}${p.papers.length > 4 ? ` and ${p.papers.length - 4} more` : ""}`;
    const canComplete = (p) => p.blockers.some((b) => COMPLETABLE.includes(b)) && !p.possible_alias_of;
    const action = (p) => p.review ? `<a class="btn small" href="#/review">Review</a>`
      : p.possible_alias_of ? `<a class="btn small" href="#/review">Alias proposal</a>`
      : canComplete(p) ? `<button class="btn small" data-action="promote" data-kind="${esc(p.kind)}" data-key="${esc(p.key)}" data-label="${esc(p.label)}">${p.tried ? "Try again" : "Complete and promote"}</button>` : "";
    const blockerTags = (p) => p.blockers.filter((b) => !/ of \d+ papers$/.test(b)).map((b) => `<span class="tag ${b.startsWith("only addressing") ? "signal" : "ghost"}">${esc(b)}</span>`).join(" ");
    return `
      <section class="section" data-fold="closed">
        ${sectionHead("Ready, but blocked", `${plural(ready.length, "candidate")} with ${minPapers} or more papers`)}
        ${ready.length ? `<div class="row-meta" style="justify-content:space-between;margin-bottom:12px">
            <p class="muted" style="margin:0;max-width:70ch">A card names a definition and a parent only when it thinks a concept is new, so well-known terms
            collect papers without promoting. Completion drafts what is missing from the papers' own quotes, in one light call per 50 candidates.
            A challenge that only addressing papers support waits for your review.</p>
            ${ready.some(canComplete) ? `<button class="btn signal" data-action="promote-all">Complete all</button>` : ""}</div>
          <div id="task-promote">${taskHtml(S.tasks.promote)}</div>
          <table class="table"><thead><tr><th>Candidate</th><th>Kind</th><th>Papers</th><th>Blocked by</th><th></th></tr></thead><tbody>
          ${ready.map((p) => `<tr><td class="t">${esc(p.label)}${p.definition ? `<div class="ev" style="font-weight:400">${esc(trunc(p.definition, 160))}</div>` : ""}</td>
            <td><span class="tag ghost">${esc(p.kind)}</span></td><td class="mono">${p.distinct}: ${papersCell(p)}</td>
            <td>${blockerTags(p)}</td><td>${action(p)}</td></tr>`).join("")}
          </tbody></table>` : `<p class="empty">Nothing at the threshold is blocked.</p>`}
      </section>
      <section class="section" data-fold="closed">
        ${sectionHead("Below the threshold", `${plural(below.length, "candidate")} with fewer than ${minPapers} papers`)}
        <table class="table"><thead><tr><th>Candidate</th><th>Kind</th><th>Papers</th><th>Closest in registry</th><th></th></tr></thead><tbody>
        ${below.slice(0, BELOW_SHOWN).map((p) => `<tr><td class="t">${esc(p.label)}</td><td><span class="tag ghost">${esc(p.kind)}</span></td>
          <td class="mono">${p.distinct} of ${minPapers}: ${papersCell(p)}</td>
          <td>${p.near_miss ? link(p.near_miss) : `<span class="muted">none</span>`}</td>
          <td>${p.possible_alias_of ? `<a class="tag signal" href="#/review">alias proposal open</a>` : ""}</td></tr>`).join("")}
        </tbody></table>
        ${below.length > BELOW_SHOWN ? `<p class="loc" style="margin-top:10px">and ${below.length - BELOW_SHOWN} more in registry/pending.json</p>` : ""}
      </section>`;
  }

  async function viewConcept([raw]) {
    const slug = decodeURIComponent(raw);
    const layer = S.layer;
    const [rec, nb, chs, all, contra] = await Promise.all([api.get(slug, { layer }), api.neighbors(slug, { layer }), api.challenges({ about: slug, layer }), api.concepts({ layer }), api.contradictions({ about: slug, layer })]);
    const fm = rec.frontmatter;
    const children = all.concepts.filter((c) => c.parents.includes(slug));
    const papers = nb.edges.filter((e) => e.direction === "in" && S.nodes.get(e.src)?.kind === "paper");
    const st = parseState(rec.sections["State of the concept"] || "");
    const col = (name, cls = "") => `<div class="${cls}"><h3>${name}</h3><div class="prose">${md(st.parts[name] || "_Nothing yet._")}</div></div>`;
    return `
      <header class="record-head">
        <div class="eyebrow"><b>Concept</b>${layerTag(S.layer)}<button class="copy" data-action="copy" data-text="${esc(slug)}">${esc(slug)}</button>
          <span>first seen ${fmtDate(fm.first_seen)}</span><span>last touched ${fmtDate(fm.last_touched)}</span>${rec.registry?.root ? `<span class="tag ghost">root</span>` : ""}</div>
        <h1 class="title wide">${esc(fm.label)}</h1>
        ${fm.aliases.length ? `<div class="venue">Also called ${esc(fm.aliases.join(", "))}</div>` : ""}
        ${attribution(fm)}
        <div class="actions">
          <a class="btn" href="#/ask?about=${enc(slug)}">Ask about it</a>
          <a class="btn" href="#/traverse/${enc(slug)}">Traverse</a>
          ${contra.length ? `<a class="btn" href="#/contradictions?about=${enc(slug)}">${plural(contra.length, "contradiction")}</a>` : ""}
        </div>
      </header>
      <div class="two">
        <div>
          <div class="prose-block"><h3>What it is</h3><div class="lede">${md(rec.sections["What it is"])}</div></div>
          <section class="section" data-fold="open">
            ${sectionHead("State of the concept", "synthesized from linked papers")}
            ${st.banner ? `<div class="banner"><p><b>Stale synthesis:</b> ${esc(st.banner.replace(/ Run `.*`.*$/, ""))}</p>
              <button class="btn small signal" data-action="synth" data-slug="${esc(slug)}">Regenerate</button></div>` : ""}
            ${st.raw !== null ? `<div class="prose">${md(st.raw)}</div>` : `<div class="state3">${col("Established")}${col("Contested", "contested")}${col("Recent shifts")}</div>`}
          </section>
          <section class="section" data-fold="open">
            ${sectionHead("Papers", plural(new Set(papers.map((e) => e.src)).size, "paper"))}
            <table class="table"><thead><tr><th>Paper</th><th>Year</th><th>Relation</th><th>Evidence</th></tr></thead><tbody>
            ${papers.map((e) => `<tr><td class="t">${link(e.src)}</td><td class="mono">${esc(S.nodes.get(e.src)?.year || "")}</td>
              <td><span class="tag">${esc(human(e.relation))}</span></td><td class="ev">${quote(e.evidence, e.location)}</td></tr>`).join("")}
            </tbody></table>
          </section>
        </div>
        <aside class="side">
          <section class="section" data-fold="closed">${sectionHead("Hierarchy", "", true)}
            ${fm.parents.map((p) => `<div class="edge"><span class="rel">broader</span>${link(p, undefined, "l")}</div>`).join("")}
            ${children.map((c) => `<div class="edge"><span class="rel">narrower</span>${link(c.slug, undefined, "l")} <span class="loc">${c.paper_count}</span></div>`).join("")}
            ${fm.related.map((p) => `<div class="edge"><span class="rel">related</span>${link(p, undefined, "l")}</div>`).join("")}
            ${fm.parents.length + children.length + fm.related.length ? "" : `<p class="empty">A root with no children.</p>`}</section>
          ${mappingsSection(rec)}
          <section class="section" data-fold="closed">${sectionHead("Challenges scoped here", chs.length, true)}
            ${chs.map((c) => `<div class="edge"><span class="rel">${c.raised_by_count} raised, ${c.addressed_by_count} addressing</span>${link(c.slug, c.label, "l")} ${statusTag(c.status)}</div>`).join("") || `<p class="empty">None.</p>`}</section>
          <section class="section" data-fold="closed">${sectionHead("Neighbourhood", `<a class="link-arrow" href="#/traverse/${enc(slug)}">traverse</a>`, true)}${ego(slug, nb)}</section>
        </aside>
      </div>`;
  }

  // Challenges ---------------------------------------------------------------
  async function viewChallenges() {
    const chs = await api.challenges();
    return `
      <div class="eyebrow"><b>Challenges</b><span>open and active are computed from the edges; the rest are approved proposals</span></div>
      <h1 class="title">What is still open</h1>
      <div class="section board">
        ${STATUSES.map((st) => {
          const items = chs.filter((c) => c.status === st);
          return `<div class="lane ${st}" data-fold="${items.length && ["open", "active"].includes(st) ? "open" : "closed"}"><div class="lane-head"><span class="num">${items.length}</span><span class="nm">${st}</span></div>
            ${items.map((c) => `<a class="card" href="${href(c.slug, "challenge")}"><span class="t">${esc(c.label)}</span>
              <div class="counts"><b>${c.raised_by_count}</b> raised <b>${c.addressed_by_count}</b> addressing</div>
              ${c.last_moved_by ? `<div class="counts">last moved ${fmtDate(c.last_moved_by.date)} by ${esc(paperShort(c.last_moved_by.paper_id))}</div>` : ""}
              <div class="about">${c.about.map((a) => `<span class="tag ghost">${esc(labelOf(a))}</span>`).join("")}</div></a>`).join("")
              || `<p class="empty" style="padding-top:14px">None.</p>`}</div>`;
        }).join("")}
      </div>`;
  }

  async function viewChallenge([raw]) {
    const slug = decodeURIComponent(raw);
    const [rec, tl, props] = await Promise.all([api.get(slug, { layer: S.layer }), api.timeline(slug, { layer: S.layer }),
      S.layer ? Promise.resolve({ open: [] }) : api.proposals()]);
    const fm = rec.frontmatter;
    const open = props.open.filter((p) => !CONTRIB.includes(p.kind) && (p.patch.slug === slug || p.patch.subject_id === slug));
    return `
      <header class="record-head">
        <div class="eyebrow"><b>Challenge</b>${layerTag(S.layer)}<button class="copy" data-action="copy" data-text="${esc(slug)}">${esc(slug)}</button>
          <span>status ${fm.status_set_by === "human" ? "set by review" : "computed from edges"}</span><span>first raised ${fmtDate(fm.first_raised)}</span></div>
        <div class="status-huge ${esc(fm.status)}">${esc(fm.status)}</div>
        <h1 class="title wide">${esc(fm.label)}</h1>
        <div class="venue">About ${fm.about.map((a) => link(a)).join(", ")}</div>
        ${attribution(fm)}
        <div class="actions"><a class="btn" href="#/ask?about=${enc(slug)}">Ask about it</a><a class="btn" href="#/traverse/${enc(slug)}">Traverse</a></div>
      </header>
      <div class="two">
        <div>
          <div class="prose-block"><h3>Statement</h3><div class="lede">${md(rec.sections.Statement)}</div></div>
          <section class="section" data-fold="closed">${sectionHead("Status narrative")}<div class="prose">${md(rec.sections["Status narrative"])}</div></section>
          <section class="section" data-fold="open">${sectionHead("Timeline", plural(tl.length, "event"))}
            <div class="tl">${tl.map((e) => e.proposal
              ? `<div class="tl-item proposal"><span class="d">${fmtDate(e.date)}</span><span class="t">${esc(e.evidence)}</span><span class="tag fill">approved ${esc(human(e.relation))}</span></div>`
              : `<div class="tl-item ${esc(e.relation)}"><span class="d">${fmtDate(e.date)}</span><span class="tag${e.relation === "raises" ? " signal" : ""}" style="margin-left:10px">${esc(human(e.relation))}</span>
                  ${link(e.paper_id, e.title, "t")}<div class="ev">${quote(e.evidence, e.location)}</div></div>`).join("")}</div>
          </section>
        </div>
        <aside class="side">
          <section class="section" data-fold="closed">${sectionHead("Counts", "", true)}
            <div class="stats" style="grid-template-columns:1fr 1fr;border:0">
              <div class="stat"><span class="num">${fm.raised_by_count}</span><span class="what">raised by</span></div>
              <div class="stat"><span class="num">${fm.addressed_by_count}</span><span class="what">addressing</span></div></div></section>
          ${mappingsSection(rec)}
          ${open.length ? `<section class="section">${sectionHead("Proposed", "", true)}${open.map((p) => `<div class="edge"><span class="rel">${esc(human(p.kind))}</span>
            <a class="l" href="#/review">${esc(p.summary)}</a></div>`).join("")}</section>` : ""}
          <section class="section" data-fold="closed">${sectionHead("Discussion", "human-owned", true)}
            ${rec.sections.Discussion?.trim() ? `<div class="notes">${md(rec.sections.Discussion)}</div>` : `<p class="empty">Nothing yet. Write under <code>## Discussion</code> in <code>${esc(rec.path)}</code>.</p>`}</section>
        </aside>
      </div>`;
  }

  // Contradictions -----------------------------------------------------------
  function vsHtml(c) {
    const side = (p, cid, text, q, loc, cls) => `<div class="${cls}">
      <a class="pt" href="${href(cid || p, cid ? "claim" : "paper")}" data-peek="${esc(p)}">${esc(paperShort(p))} ${cid ? `#${esc(cid.split("#")[1])}` : ""}: ${esc(trunc(labelOf(p), 60))}</a>
      <p class="ct">${esc(text || "")}</p><div class="ev">${quote(q, loc)}</div></div>`;
    const ask = `How do ${paperShort(c.src_paper)} and ${paperShort(c.dst_paper)} disagree, and can both be right?`;
    return `<div class="vs">
      ${side(c.src_paper, c.src_claim, c.src_text, c.src_quote, c.src_location, "side-a")}
      <div class="ne" aria-label="contradicts">≠</div>
      ${side(c.dst_paper, c.dst_claim, c.dst_text, c.dst_quote, c.dst_location, "side-b")}
      <div class="why">${esc(paperShort(c.src_paper))} says: <span class="quote">${esc(c.evidence)}</span>
        <a class="link-arrow" style="margin-left:14px" href="#/ask?q=${enc(ask)}">ask about this</a></div>
    </div>`;
  }
  async function viewContradictions(_, params) {
    const about = params.get("about");
    const [rows, all] = await Promise.all([api.contradictions({ about }), api.concepts()]);
    const scopes = all.concepts.filter((c) => c.paper_count >= 3);
    return `
      <div class="eyebrow"><b>Contradictions</b><span>claim pairs joined by a contradicts edge, both quotes checked against the text</span></div>
      <h1 class="title">Where your papers disagree</h1>
      <div data-fold="closed"><div class="ph-head phone-only"><h2>Filter by concept<small>${about ? esc(labelOf(about)) : "All concepts"}</small></h2></div>
      <div class="filters">
        <a class="opt" href="#/contradictions" aria-pressed="${!about}">All</a>
        ${scopes.map((c) => `<a class="opt" href="#/contradictions?about=${enc(c.slug)}" aria-pressed="${about === c.slug}">${esc(c.label)}</a>`).join("")}
      </div></div>
      <div class="section">${rows.map(vsHtml).join("") || `<p class="empty">No contradictions in this scope.</p>`}</div>`;
  }

  // Traverse -------------------------------------------------------------------
  const REL_ORDER = ["claims", "in paper", "introduces", "evaluates", "applies", "critiques", "assumes", "surveys", "raises", "addresses",
    "partially-addresses", "reframes", "evidences", "about", "builds-on", "extends", "replicates", "contradicts", "compares-against",
    "supports", "refines", "cites", "parent-of", "related-to"];
  async function colData(id) {
    const kind = kindOf(id);
    const nb = await api.neighbors(id).catch(() => ({ edges: [] }));
    const groups = new Map();
    const add = (dir, rel, item) => {
      const key = `${dir}|${rel}`;
      if (!groups.has(key)) groups.set(key, { dir, rel, items: [] });
      const g = groups.get(key);
      if (!g.items.some((x) => x.id === item.id)) g.items.push(item);
    };
    if (kind === "paper") (await api.get(id)).frontmatter.claims.forEach((c) => add("out", "claims", { id: c.id }));
    if (kind === "claim") add("out", "in paper", { id: id.split("#")[0] });
    for (const e of nb.edges) add(e.direction, e.relation, { id: e.direction === "out" ? e.dst : e.src, evidence: e.evidence, location: e.location });
    const rank = (g) => REL_ORDER.indexOf(g.rel) * 2 + (g.dir === "in" ? 1 : 0);
    return { id, kind, groups: [...groups.values()].sort((a, b) => rank(a) - rank(b)) };
  }
  const groupLabel = (g) => g.rel === "claims" ? "Claims" : g.rel === "in paper" ? "Paper" : g.dir === "out" ? `${human(g.rel)} →` : `← ${human(g.rel)}`;
  const traverseHref = (path) => `#/traverse/${path.map(enc).join("/")}`;

  // On a phone only the last column shows, so it repeats how the step before led to it.
  const viaHtml = (g, id) => {
    const it = g?.items.find((x) => x.id === id);
    return it ? `<div class="col-via phone-only">${esc(groupLabel(g))}${it.evidence ? `: ${quote(it.evidence, it.location)}` : ""}</div>` : "";
  };
  async function viewTraverse([raw]) {
    const path = (raw || "").split("/").filter(Boolean).map(decodeURIComponent);
    if (!path.length) return traverseStart();
    const cols = await Promise.all(path.map(colData));
    const hop = (k) => cols[k].groups.find((g) => g.items.some((x) => x.id === path[k + 1]));
    const trail = path.map((id, k) => {
      const h = k < path.length - 1 ? hop(k) : null;
      return `<a href="${traverseHref(path.slice(0, k + 1))}"${k === path.length - 1 ? ' class="cur"' : ""}>${esc(shortLabel(id))}</a>${h ? `<span class="hop">${esc(groupLabel(h))}</span>` : ""}`;
    }).join("");
    const last = path[path.length - 1];
    const askQ = path.length > 1 ? `How is ${shortLabel(path[0])} connected to ${shortLabel(last)}?` : `What should I know about ${shortLabel(last)}?`;
    return {
      html: `
      <div class="eyebrow"><b>Traverse</b><span>each step opens the neighbours of what you picked, with the quote behind the edge</span></div>
      <div class="row-meta" style="justify-content:space-between">
        <nav class="trail" aria-label="Path">${trail}</nav>
        <div class="row-meta"><a class="btn small" href="${href(last)}">Open record</a><a class="btn small" href="#/ask?q=${enc(askQ)}">Ask about this path</a>
          <button class="btn small" data-action="palette" data-mode="traverse">New start</button></div>
      </div>
      <div class="cols" id="cols">
        ${cols.map((c, i) => `<div class="col">
          <div class="col-head"><span class="k"><span>${esc(c.kind)}</span><a href="${href(c.id)}">open</a></span>
            <span class="l${c.kind === "claim" ? " is-claim" : ""}">${esc(c.kind === "claim" ? labelOf(c.id) : labelOf(c.id))}</span>${i ? viaHtml(hop(i - 1), c.id) : ""}</div>
          ${c.groups.map((g) => `<div class="grp"><div class="grp-h"><span>${esc(groupLabel(g))}</span><span>${g.items.length}</span></div>
            ${g.items.map((it) => {
              const k = kindOf(it.id);
              const sel = path[i + 1] === it.id;
              const lab = k === "claim" && g.rel === "claims" ? `#${it.id.split("#")[1].slice(1)} ${labelOf(it.id)}` : k === "claim" ? `${shortLabel(it.id)}: ${labelOf(it.id)}` : labelOf(it.id);
              return `<button class="item" data-action="walk" data-col="${i}" data-id="${esc(it.id)}" aria-selected="${sel}">
                <span class="kd k-${esc(k)}"></span><span class="il${k === "claim" ? " is-claim" : ""}">${esc(trunc(lab, 140))}</span>
                ${sel && it.evidence ? `<span class="iev">${quote(it.evidence, it.location)}</span>` : ""}</button>`;
            }).join("")}</div>`).join("") || `<p class="empty">No edges.</p>`}
        </div>`).join("")}
      </div>
      <div class="legend" style="margin-top:14px"><span><i class="kd k-paper"></i>paper</span><span><i class="kd k-concept"></i>concept</span>
        <span><i class="kd k-challenge"></i>challenge</span><span><i class="kd k-claim"></i>claim</span><span>← → edge direction</span></div>`,
      mount() { const c = $("#cols"); c.scrollLeft = c.scrollWidth; },
    };
  }
  async function traverseStart() {
    const [{ concepts }, chs, papers] = await Promise.all([api.concepts(), api.challenges(), api.papers({ sort: "added" })]);
    const block = (title, items) => `<section class="section c-4">${sectionHead(title, "", true)}${items.join("")}</section>`;
    const row = (id, label, meta) => `<div class="edge"><a class="l" href="${traverseHref([id])}">${esc(label)}</a>${meta ? ` <span class="loc">${esc(meta)}</span>` : ""}</div>`;
    return `
      <div class="eyebrow"><b>Traverse</b></div>
      <h1 class="title">Start anywhere, follow the edges</h1>
      <p class="lede">Pick a starting point. Each step opens a column with that node's neighbours, grouped by relation, and the quote that justifies the link.</p>
      <div class="actions" style="margin-top:22px"><button class="btn primary" data-action="palette" data-mode="traverse">Search for a start <kbd>/</kbd></button></div>
      <div class="grid">
        ${block("Concepts", [...concepts].sort((a, b) => b.paper_count - a.paper_count).slice(0, 8).map((c) => row(c.slug, c.label, `${c.paper_count}`)))}
        ${block("Challenges", chs.filter((c) => c.status !== "retired").map((c) => row(c.slug, c.label, c.status)))}
        ${block("Recent papers", papers.slice(0, 8).map((p) => row(p.id, p.title, p.year)))}
      </div>`;
  }

  // Drop -------------------------------------------------------------------
  const STAGES = ["intake", "acquire", "card", "resolve", "link", "delta", "synthesize", "index"];
  const titleFromFile = (n) => n.replace(/\.(pdf|bib)$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  async function stageFiles(files) {
    if (!can("contributor")) return toast("Adding papers needs the contributor role on this knowledge base");
    const ok = [...files].filter((f) => {
      const good = ["pdf", "bib"].includes((f.name.split(".").pop() || "").toLowerCase());
      if (!good) toast(`Skipped ${f.name}: only PDF and .bib files`);
      return good;
    });
    if (!ok.length) return;
    if (!location.hash.startsWith("#/drop")) location.hash = "#/drop";
    for (const f of ok) {
      try {
        const item = api.stage ? await api.stage(f) : null;
        S.staged.push(item || { kind: f.name.split(".").pop().toLowerCase(), label: f.name, title: titleFromFile(f.name), size: f.size });
      } catch (e) { toast(`Could not upload ${f.name}: ${e.message}`); }
      paintDrop();
    }
    refreshPlan();
  }
  function stageLines(text) {
    let n = 0;
    for (const raw of text.split(/\s*\n\s*/)) {
      const line = raw.trim();
      if (!line) continue;
      const kind = /^10\.\d{4,}\//.test(line) ? "doi" : /^(arxiv:)?\d{4}\.\d{4,5}(v\d+)?$/i.test(line) ? "arxiv" : /^https?:\/\//.test(line) ? "url" : null;
      if (!kind) { toast(`Not a DOI, arXiv id, or URL: ${line}`); continue; }
      S.staged.push({ kind, label: line, title: line });
      n++;
    }
    if (n) refreshPlan();
  }
  async function refreshPlan() {
    S.plan = null;
    paintDrop();
    try { S.plan = S.staged.length ? await api.plan(S.staged) : null; } catch (e) { toast(`Plan failed: ${e.message}`); }
    paintDrop();
  }
  const sizeOf = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);
  function gridHtml(items, states, details, removable) {
    return `<div class="staged section">
      <div class="h">Kind</div><div class="h">Item</div>${STAGES.map((s) => `<div class="h">${s === "synthesize" ? "synth" : s === "resolve" ? "resolv" : s}</div>`).join("")}
      ${items.map((it, i) => `
        <div class="kind">${esc(it.kind)}${removable ? `<br><button class="copy" data-action="unstage" data-i="${i}">remove</button>` : ""}</div>
        <div><div class="nm">${esc(it.title)}</div><div class="det">${esc(details?.[i] || (it.size ? `${it.label}, ${sizeOf(it.size)}` : it.label))}</div></div>
        ${STAGES.map((s) => `<div class="cell ${states?.[i]?.[s] || ""}"><i></i></div>`).join("")}`).join("")}
    </div>`;
  }
  function dropLive() {
    const j = S.job;
    if (j) {
      return `${gridHtml(j.items, j.states, j.details, false)}
        <div class="log" id="log" style="margin-top:22px">${j.log.map((l) => `<div><span class="ts">${l.t.toTimeString().slice(0, 8)}</span>${esc(l.text)}</div>`).join("")}</div>
        ${j.done ? `<div class="done-banner"><div><div class="big">${j.done.status && j.done.status !== "success" ? esc(j.done.status) : "Done"}. ${plural(j.done.papers, "paper")}, $${(j.done.cost_usd || 0).toFixed(2)}</div>
            <div class="loc" style="color:inherit;opacity:.7;margin-top:10px">${plural(j.done.calls, "model call")} in ${j.done.duration_s} s; ${plural(j.done.rejected_items, "quote")} rejected by the evidence check${j.done.reason ? `; ${esc(j.done.reason)}` : ""}${doneCache(j.done.summary?.cache)}</div></div>
            <div class="row-meta"><a class="btn" href="#/papers?status=unread">See unread</a><button class="btn" data-action="new-drop">Drop more</button></div></div>
          ${(j.done.created || []).length ? `<div class="section">${sectionHead("What the new papers change", "", true)}${j.done.created.map((pid) => {
            const info = (j.done.papers_info || {})[pid] || {};
            return `<div class="edge"><a class="l" href="${href(pid, "paper")}">${esc(info.title || pid)}</a>
              <div class="ev">${info.delta ? inline(info.delta) : `<span class="muted">No breakdown: the knowledge base had too few papers, or none were close enough.</span>`}</div></div>`;
          }).join("")}</div>` : ""}` : ""}`;
    }
    const p = S.plan;
    return `
      <label class="dropzone${S.staged.length ? " compact" : ""}" id="dz"><input type="file" multiple accept=".pdf,.bib" id="dz-file" aria-label="Choose PDFs or .bib files">
        <div><div class="mega"><span class="desk-only">Drop<br>papers</span><span class="phone-only">Choose files</span></div><p>PDFs or .bib files<span class="desk-only">, anywhere on the page, or click to choose</span>.</p></div></label>
      <div class="paste"><textarea id="paste" rows="1" placeholder="or paste DOIs, arXiv ids, or URLs, one per line"></textarea><button class="btn primary" data-action="paste-add">Add</button></div>
      ${S.staged.length ? `${gridHtml(S.staged, null, null, true)}
        ${p?.duplicates?.length ? dupHtml(p.duplicates) : ""}
        ${p?.near_hits?.length ? nearHitsHtml(p.near_hits) : ""}
        <div class="plan">
          <div><span class="num">${p ? p.papers : "…"}</span><span class="what">papers</span></div>
          <div><span class="num">${p ? p.calls.card + p.calls.light + p.calls.synth + (p.calls.delta || 0) : "…"}</span><span class="what">model calls at most</span></div>
          <div><span class="num">${p ? `$${p.est_usd.toFixed(2)}` : "…"}</span><span class="what">estimate, ${esc(p?.model || "")}</span></div>
          <div><span class="num">${p ? `${Math.ceil(p.est_s / 60)} min` : "…"}</span><span class="what">about</span></div>
          <div></div>
          <div class="row-meta"><button class="btn" data-action="clear-staged">Clear</button><button class="btn signal" data-action="run-sync"${p ? "" : " disabled"}>Run sync</button></div>
        </div>` : ""}`;
  }
  function doneCache(c) {
    if (!c || !(c.reused || c.deferred)) return "";
    return `; ${c.reused ? `${plural(c.reused, "card")} reused from the cache, saving about ${usd(c.saved_usd)}` : ""}${c.reused && c.deferred ? "; " : ""}${c.deferred ? `${plural(c.deferred, "paper")} wait for your decision in Review` : ""}`;
  }
  function dupChoice(d) {
    if (!(d.origin in S.dupChoice)) {
      const strong = d.matches.find((m) => m.level !== "possible");
      S.dupChoice[d.origin] = strong ? "skip" : "add";
    }
    return S.dupChoice[d.origin];
  }
  function dupHtml(dups) {
    return `<section class="section dups">
      ${sectionHead("Already in the knowledge base?", plural(dups.length, "item"), true)}
      ${dups.map((d) => {
        if (d.merges_into) {
          return `<div class="dup"><div class="nm">${esc(d.title || d.origin)}</div>
            <div class="ev">Same paper as ${link(d.merges_into)} (${esc(d.merge_reason)}). Its file and ids are added to that record; no new paper.</div></div>`;
        }
        const cur = dupChoice(d);
        const opt = (value, label) => `<button class="opt" data-action="dup" data-origin="${esc(d.origin)}" data-value="${esc(value)}" aria-pressed="${cur === value}">${label}</button>`;
        return `<div class="dup"><div class="nm">${esc(d.title || d.origin)}</div>
          ${d.matches.map((m) => `<div class="ev"><span class="tag ${m.level === "possible" ? "ghost" : "signal"}">${esc(m.level)}</span>
            ${link(m.paper_id, m.title || m.paper_id)} ${m.year ? `(${esc(m.year)})` : ""} <span class="loc">${esc(m.reasons.join("; "))}${m.text_status && m.text_status !== "full" ? `; that record is ${esc(m.text_status)}` : ""}</span></div>`).join("")}
          <div class="filters" style="margin:10px 0 0">${opt("skip", "Skip")}${d.matches.slice(0, 2).map((m) => opt(`attach:${m.paper_id}`, `Attach to ${esc(paperShort(m.paper_id))}`)).join("")}${opt("add", "Add as new")}</div></div>`;
      }).join("")}
    </section>`;
  }
  function paintDrop() {
    const el = $("#drop-live");
    if (!el) return;
    el.innerHTML = dropLive();
    const log = $("#log");
    if (log) log.scrollTop = log.scrollHeight;
    const f = $("#dz-file");
    if (f) f.addEventListener("change", () => { stageFiles(f.files); f.value = ""; });
    const t = $("#paste");
    if (t) t.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { stageLines(t.value); } });
  }
  function onJobEvent(ev) {
    const j = S.job;
    if (!j) return;
    if (ev.type === "stage") {
      for (const i of ev.item === "*" ? j.items.map((_, k) => k) : [ev.item]) j.states[i][ev.stage] = ev.state;
      if (ev.detail) {
        const d = (j.stageDetails[ev.item] ||= {});
        d[ev.stage] = ev.detail;
        j.details[ev.item] = d.card && ev.stage !== "card" ? `card: ${d.card}` : `${ev.stage}: ${ev.detail}`;
      }
    } else if (ev.type === "log") {
      j.log.push({ t: new Date(), text: ev.text });
    } else if (ev.type === "error") {
      j.log.push({ t: new Date(), text: `error: ${ev.text}` });
      j.done = { status: "failure", reason: ev.text, papers: 0, calls: 0, cost_usd: 0, duration_s: 0, rejected_items: 0, created: [] };
    } else if (ev.type === "done") {
      j.done = ev.run;
      j.log.push({ t: new Date(), text: `done: ${plural(ev.run.papers, "paper")}, ${plural(ev.run.calls, "call")}, $${ev.run.cost_usd.toFixed(2)}` });
      toast(`Sync finished: ${plural(ev.run.papers, "paper")} added`);
      refreshMeta();
    }
    paintDrop();
  }
  async function viewDrop() {
    const ov = await api.overview();
    return {
      html: `
      <div class="eyebrow"><b>Drop</b><span>files land in inbox/, then acadus-kb add runs the pipeline on them</span></div>
      <h1 class="title">Add papers</h1>
      <div id="drop-live"></div>
      <section class="section" data-fold="closed">
        ${sectionHead("Past runs", tech(".acadus-kb/runs/"), true)}
        <table class="table"><thead><tr><th>When</th><th>Command</th><th>Papers</th><th>Calls</th><th>Cost</th><th>Quotes rejected</th><th>Notes</th></tr></thead><tbody>
          ${ov.runs.map((r) => `<tr><td class="mono">${fmtDate(r.at)}</td><td class="mono">${esc(r.command)}</td><td>${r.papers}</td><td>${r.calls}</td>
            <td class="mono">$${r.cost_usd.toFixed(2)}</td><td>${r.rejected_items}</td><td class="ev">${esc(r.notes.join("; "))}</td></tr>`).join("")}
        </tbody></table>
      </section>`,
      mount: paintDrop,
    };
  }

  // Ask --------------------------------------------------------------------
  function answerHtml(t) {
    const cites = [];
    const text = t.result ? t.text : t.text.replace(/\[\[[^\]]*$/, "");
    const html = md(text, {
      cite: (id) => {
        let n = cites.indexOf(id) + 1;
        if (!n) { cites.push(id); n = cites.length; }
        return `<sup class="cite"><a href="${href(id)}" data-peek="${esc(id)}">${n}</a></sup>`;
      },
    });
    return { html, cites };
  }
  function turnHtml(t, i) {
    const { html, cites } = answerHtml(t);
    return `<article class="turn" id="turn-${i}">
      <div>
        <h2 class="q">${esc(t.q)}</h2>
        ${t.about ? `<div class="scope" style="margin:-8px 0 16px">scope <span class="tag ghost">${esc(labelOf(t.about))}</span></div>` : ""}
        ${t.notice ? `<div class="notice">${esc(t.notice)}</div>` : ""}
        <div class="answer${t.result ? "" : " streaming"}">${html || `<p class="empty">Reading the knowledge base. The trace lists each tool call.</p>`}</div>
        ${cites.length ? `<div class="sources">${cites.map((id, n) => {
          const k = kindOf(id), pid = k === "claim" ? id.split("#")[0] : id;
          return `<div class="src"><span class="n">${n + 1}</span><div>${link(pid, labelOf(pid), "t")}
            ${k === "claim" ? `<div class="c"><span class="loc">#${esc(id.split("#")[1])}</span> ${esc(labelOf(id))}</div>` : ""}</div></div>`;
        }).join("")}</div>` : ""}
        ${t.result ? `<div class="meta-foot"><span>${esc(t.result.model)} via ${esc(t.result.engine || "claude -p")}</span><span>${plural(t.tools.length, "tool call")}</span>
          <span>${plural(t.result.turns, "turn")}</span><span>${(t.result.duration_ms / 1000).toFixed(1)} s</span><span>$${t.result.cost_usd.toFixed(3)}</span>
          <button class="copy" data-action="copy" data-text="${esc(`## ${t.q}\n\n${t.text}`)}">copy as markdown</button></div>` : ""}
      </div>
      <aside class="trace" data-fold="closed"><span class="label">Trace</span>
        ${t.tools.map((x) => `<div class="tcall${x.pending ? " pending" : ""}"><div class="nm">${esc(x.name)}</div>
          <div class="in">${esc(Object.entries(x.input).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", "))}</div>
          <div class="out">${x.pending ? "running" : `${esc(x.summary)}, ${x.ms} ms`}</div></div>`).join("") || `<div class="tcall pending"><div class="out">starting</div></div>`}
      </aside>
    </article>`;
  }
  function paintTurn(i) {
    const el = document.getElementById(`turn-${i}`);
    if (el) el.outerHTML = turnHtml(S.thread[i], i);
    phone?.layout($("#thread"));
  }
  function ask(q, about) {
    q = q.trim();
    if (!q) return;
    const t = { q, about, text: "", tools: [], notice: null, result: null };
    S.thread.push(t);
    const i = S.thread.length - 1;
    const th = $("#thread");
    if (th) { th.insertAdjacentHTML("afterbegin", turnHtml(t, i)); $(".suggest")?.remove(); phone?.layout(th); }
    api.ask(q, { about, layer: S.askLayer || null }, (ev) => {
      if (ev.type === "notice") t.notice = ev.text;
      else if (ev.type === "tool_use") t.tools.push({ name: ev.name, input: ev.input, pending: true });
      else if (ev.type === "tool_result") Object.assign(t.tools.find((x) => x.pending && x.name === ev.name) || {}, { pending: false, summary: ev.summary, ms: ev.ms });
      else if (ev.type === "text") t.text += ev.delta;
      else if (ev.type === "final") t.text = ev.text;
      else if (ev.type === "result") t.result = ev;
      else if (ev.type === "error") { t.notice = ev.text; t.result = { model: "", turns: 0, duration_ms: 0, cost_usd: 0 }; }
      paintTurn(i);
    });
  }
  async function viewAsk(_, params) {
    const about = params.get("about");
    const q = params.get("q") || "";
    const hist = await api.asks();
    S.history = hist;
    const sugg = ["What is contested about trust calibration?", "Which challenges have no addressing paper yet?",
      "What do my papers say about newcomers and assistants?", "What should I read before the onboarding replication?"];
    return {
      html: `
      <div class="eyebrow"><b>Ask</b><span>answered with the acadus-kb tools, read-only</span></div>
      <form class="askbox" id="askf"><textarea id="askq" rows="1" enterkeyhint="send" placeholder="Ask your papers anything." aria-label="Question">${esc(q)}</textarea>
        <button class="btn signal" type="submit">Ask</button></form>
      <div class="scope">Scope <span class="tag fill">${about ? esc(labelOf(about)) : "whole knowledge base"}</span>${about ? `<a class="copy" href="#/ask">clear</a>` : ""}
        <span>every citation links to a claim and its quote</span></div>
      ${(S.overview?.upstreams || []).length ? `<div class="filters layers"><span class="label muted">Layers</span>
        ${[["", "All"], ["local", "Local"], ...S.overview.upstreams.map((u) => [u.name, u.name])].map(([v, w]) => `<button class="opt" data-action="ask-layer" data-layer="${esc(v)}" aria-pressed="${(S.askLayer || "") === v}">${esc(w)}</button>`).join("")}
      </div>` : ""}
      ${S.thread.length ? "" : `<div class="suggest">${sugg.map((s) => `<button data-action="ask-suggest" data-q="${esc(s)}">${esc(s)}</button>`).join("")}</div>`}
      <div class="thread" id="thread">${S.thread.map(turnHtml).reverse().join("")}</div>
      <section class="history">${sectionHead("Earlier", tech(".acadus-kb/asks/"), true)}
        ${hist.map((h, i) => `<a href="#/ask" data-action="${h.answer ? "ask-saved" : "ask-suggest"}" data-i="${i}" data-q="${esc(h.question)}">${esc(h.question)}<span>${fmtDate(h.asked_at)}, $${(h.result.cost_usd || 0).toFixed(2)}</span></a>`).join("") || `<p class="empty">Nothing asked yet.</p>`}</section>`,
      mount() {
        const ta = $("#askq");
        const fit = () => { ta.style.height = "auto"; ta.style.height = `${ta.scrollHeight}px`; };
        ta.addEventListener("input", fit);
        ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#askf").requestSubmit(); } });
        $("#askf").addEventListener("submit", (e) => { e.preventDefault(); ask(ta.value, about); ta.value = ""; fit(); });
        fit();
        if (!q && !phone?.is()) ta.focus();     // on a phone the keyboard would cover the page
      },
    };
  }

  // Review -----------------------------------------------------------------
  async function viewReview() {
    const [{ open, resolved }, mine] = await Promise.all([api.proposals(),
      HOSTED && can("contributor") ? api.contributions().catch(() => null) : Promise.resolve(null)]);
    return `
      <div class="eyebrow"><b>Review</b><span>proposals/open/</span><span>nothing here is ever applied without you</span></div>
      <h1 class="title">${open.length ? `${plural(open.length, "proposal")} waiting` : "Nothing waiting"}</h1>
      <div class="section">
        ${open.map((p) => `<article class="prop">
          <div>
            <span class="kind">${esc(human(p.kind))}</span>
            <p class="sum">${esc(p.summary)}</p>
            ${p.kind === "map-concept" || p.kind === "remap" ? mapProposal(p) : CONTRIB.includes(p.kind) ? contribProposal(p) : extProposalHtml(p)}
            ${p.kind === "reuse-card" && p.patch?.near ? `<div class="nearhit">${nearHtml(p.patch.near, { mine: p.patch.near.local?.title })}
              <p class="hint">${p.patch.source === "self" ? "Approve keeps the card and drops the items whose quotes are gone. Reject makes the paper stale, and the next sync cards it again."
                : "Approve reuses the card and drops the quotes that are not in this paper's text. Reject cards the paper with a model on the next sync."}</p></div>`
              : `<div class="prose">${md(p.rationale)}</div>`}
            <div class="ev">${(isExtProposal(p.kind) ? p.evidence.filter((e) => e.kind !== "result") : p.evidence).map((e) => `<div>${link(e.paper_id, paperShort(e.paper_id))}${e.upstream ? ` <span class="loc">same work as ${esc(e.upstream)}: ${esc(e.upstream_paper_id)}</span>` : ""}: ${quote(e.quote || e.evidence, e.location)}</div>`).join("")}</div>
            <div class="loc" style="margin-top:12px">${esc(p.id)}, filed by ${esc(p.created_by)} ${ago(p.created_at)}</div>
          </div>
          <div class="decide">
            ${p.kind === "map-concept" || p.kind === "remap" ? "" : CONTRIB.includes(p.kind)
              ? `<details><summary class="label">Everything it sent</summary><pre>${esc(JSON.stringify(p.patch, null, 2))}</pre></details>`
              : `<span class="label">Patch</span><pre>${esc(JSON.stringify(p.kind === "reuse-card" && p.patch?.near ? { ...p.patch, near: "(shown at the left)" } : p.patch, null, 2))}</pre>`}
            <textarea id="note-${esc(p.id)}" placeholder="Note for the record (optional)"></textarea>
            <div class="row-meta"><button class="btn primary" data-action="decide" data-id="${esc(p.id)}" data-outcome="approved">Approve</button>
              <button class="btn" data-action="decide" data-id="${esc(p.id)}" data-outcome="rejected">Reject</button></div>
          </div>
        </article>`).join("") || `<p class="empty">The pipeline files merges, aliases, reparenting, and status changes here for you to decide.</p>`}
      </div>
      ${myContributions(mine?.contributions)}
      <section class="section" data-fold="closed">${sectionHead("Decided", tech("proposals/resolved/"), true)}
        ${resolved.map((p) => `<div class="resolved-row"><span class="d">${fmtDate(p.decision.at)}</span>
          <span class="tag ${p.decision.outcome === "approved" ? "fill" : "ghost"}">${esc(p.decision.outcome)}</span>
          <span>${esc(p.summary)}${p.decision.note ? ` <span class="muted">${esc(p.decision.note)}</span>` : ""}</span></div>`).join("")}
      </section>`;
  }

  // Search palette ----------------------------------------------------------
  function openPalette(mode = "open") {
    S.palette = { mode, results: [], sel: 0 };
    overlay.innerHTML = `<div class="palette" role="dialog" aria-label="Search">
      <div class="bar"><input class="in" id="pin" placeholder="${mode === "traverse" ? "Start traversing from…" : "Search papers, concepts, claims"}" autocomplete="off" spellcheck="false" enterkeyhint="search"><button class="phone-only" data-action="palette-close">Cancel</button></div>
      <div class="hint"><span>${mode === "traverse" ? "enter starts a traversal" : "enter opens, alt+enter traverses"}</span><span>esc closes</span></div>
      <div class="res" id="pres"><p class="empty">Try “calibrated trust”, “newcomers”, or “oversight”. Registry aliases expand automatically.</p></div></div>`;
    const input = $("#pin");
    let timer;
    input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => runSearch(input.value), 70); });
    input.addEventListener("keydown", (e) => {
      const p = S.palette;
      if (e.key === "Escape") closePalette();
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); p.sel = Math.max(0, Math.min(p.results.length - 1, p.sel + (e.key === "ArrowDown" ? 1 : -1))); paintHits(); }
      else if (e.key === "Enter" && p.results[p.sel]) { e.preventDefault(); choose(p.results[p.sel], e.altKey || p.mode === "traverse"); }
    });
    overlay.querySelector(".palette").addEventListener("click", (e) => { if (e.target.classList.contains("palette")) closePalette(); });
    input.focus();
  }
  function closePalette() { overlay.innerHTML = ""; S.palette = null; }
  function choose(r, traverse) {
    closePalette();
    location.hash = traverse ? traverseHref([r.id]) : href(r.id, r.kind, r.layer || null);
  }
  async function runSearch(q) {
    const { results } = await api.search(q, { limit: 40 });
    if (!S.palette) return;
    S.palette.results = [...results].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
    S.palette.sel = 0;
    paintHits(q);
  }
  function paintHits(q) {
    const p = S.palette, box = $("#pres");
    if (!box) return;
    if (!p.results.length) { box.innerHTML = q ? `<p class="empty">Nothing matches. Semantic search over the PDFs lives in zotero-mcp.</p>` : ""; return; }
    let html = "", last = null;
    p.results.forEach((r, i) => {
      if (r.kind !== last) { last = r.kind; html += `<div class="kh"><span>${r.kind}s</span><span class="mono">${p.results.filter((x) => x.kind === r.kind).length}</span></div>`; }
      const sn = esc(r.snippet).replace(/\[([^\]]+)\]/g, "<mark>$1</mark>");
      const label = r.kind === "claim" ? `${shortLabel(r.id)}` : r.label;
      html += `<a class="hit" href="${href(r.id, r.kind, r.layer || null)}" data-i="${i}" aria-selected="${i === p.sel}"><span class="kd k-${r.kind}" style="margin-top:6px"></span>
        <div><div class="hl">${layerTag(r.layer)} ${esc(label)}</div><div class="sn">${sn}${(r.also_in || []).length ? ` <span class="also">also in ${r.also_in.map((a) => esc(a.layer)).join(", ")}</span>` : ""}</div></div></a>`;
    });
    box.innerHTML = html;
    box.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    box.onclick = (e) => {
      const a = e.target.closest(".hit");
      if (!a) return;
      e.preventDefault();
      choose(p.results[+a.dataset.i], e.altKey || p.mode === "traverse");
    };
  }

  // Actions -----------------------------------------------------------------
  const actions = {
    palette: (el) => openPalette(el.dataset.mode),
    "palette-close": () => closePalette(),
    theme: () => {
      const order = ["auto", "light", "dark"];
      const next = order[(order.indexOf(localStorage.getItem("acadus-theme") || "auto") + 1) % 3];
      localStorage.setItem("acadus-theme", next);
      applyTheme();
      renderRail();
    },
    copy: (el) => { navigator.clipboard?.writeText(el.dataset.text); toast("Copied"); },
    async mark(el) {
      const layer = el.dataset.layer || null;
      const r = await api.mark(el.dataset.id, el.dataset.status, layer);
      $$(`[data-action="mark"][data-id="${CSS.escape(el.dataset.id)}"]`).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.status === el.dataset.status)));
      toast(`Marked ${el.dataset.status}. acadus-kb mark ${el.dataset.id} ${r.reading.status}${layer ? ` --layer ${layer}` : ""}`);
      refreshMeta();
    },
    pull(el) {
      const name = el.dataset.name || null;
      runTask("pull", name ? `acadus-kb pull ${name}` : "acadus-kb pull", (on) => api.pull(name, on), (done) => {
        const rows = done?.summary?.upstreams || [];
        if (rows.length) toast(rows.map((r) => `${r.name}: ${r.status === "pulled" ? `pulled ${r.papers} papers` : r.status === "unchanged" ? "up to date" : `${r.status}${r.reason ? `, ${r.reason}` : ""}`}`).join("; "));
        setTimeout(() => refreshMeta().then(route), 300);
      });
    },
    async "copy-in"(el) {
      const slot = $("#task-copy-slot");
      let plan;
      try { plan = await api.copyPlan(el.dataset.ref); } catch (e) { return toast(`Could not plan the copy: ${e.message}`); }
      if (plan.status === "no-op") { toast(plan.reason); return; }
      slot.innerHTML = `<div class="banner"><p><b>Copy into my KB.</b>
        ${plan.card_from_upstream ? `The card comes from ${esc(plan.upstream)}: no card is paid for when this knowledge base fetches the same text, or a version whose quotes still match; a version that does not match waits for your decision in Review.`
          : `${esc(plan.card_note || "The upstream has no usable card.")} A card made here would cost about ${usd(plan.est_usd)}.`}
        The paper is added unread, and your reading state and notes stay in your own overlay.</p>
        <span class="row-meta"><button class="btn small primary" data-action="copy-run" data-ref="${esc(el.dataset.ref)}">Copy</button>
        <button class="btn small" data-action="copy-cancel">Cancel</button></span></div><div id="task-copy">${taskHtml(S.tasks.copy)}</div>`;
    },
    "copy-cancel": () => { const slot = $("#task-copy-slot"); if (slot) slot.innerHTML = ""; },
    "copy-run"(el) {
      runTask("copy", `acadus-kb copy ${el.dataset.ref}`, (on) => api.copy(el.dataset.ref, on), (done) => {
        const id = (done?.created || [])[0];
        if (done?.status === "success" && id) { toast("Copied into your knowledge base"); location.hash = href(id, "paper", null); }
      });
    },
    "ask-layer": (el) => { S.askLayer = el.dataset.layer || null; route(); },
    async decide(el) {
      const note = document.getElementById(`note-${el.dataset.id}`)?.value || null;
      let choice = null;
      const target = document.getElementById(`target-${el.dataset.id}`);
      if (el.dataset.outcome === "approved" && target) {
        if (!target.value) return toast("Choose where the new entry goes first");
        choice = { target: target.value };
      } else if (el.dataset.outcome === "approved" && document.querySelector(`input[name="choice-${CSS.escape(el.dataset.id)}"]`)) {
        const pick = document.querySelector(`input[name="choice-${CSS.escape(el.dataset.id)}"]:checked`);
        if (!pick) return toast("Pick a new target or drop the mapping first");
        choice = pick.value ? { target: pick.value } : { drop: true };
      }
      try { await api.decide(el.dataset.id, el.dataset.outcome, note, choice); } catch (e) { return toast(`Could not ${el.dataset.outcome === "approved" ? "approve" : "reject"}: ${e.message}`); }
      toast(`${el.dataset.outcome === "approved" ? "Approved" : "Rejected"} ${el.dataset.id}`);
      await refreshMeta();
      route();
    },
    synth: (el) => toast(`Run: acadus-kb synth concept ${el.dataset.slug}`),
    "edit-notes": (el) => {
      const block = el.closest(".notes-block");
      const ed = block.querySelector(".notes-edit");
      ed.hidden = !ed.hidden;
      if (!ed.hidden) ed.querySelector("textarea").focus();
    },
    async "save-notes"(el) {
      const block = el.closest(".notes-block");
      const text = block.querySelector("textarea").value;
      try {
        await (el.dataset.kind === "team" ? api.teamNotes(el.dataset.id, text) : api.notes(el.dataset.id, text));
        toast(el.dataset.kind === "team" ? "Team notes saved" : "Your notes are saved");
        route();
      } catch (e) { toast(`Not saved: ${e.message}`); }
    },
    heal(el) {
      const mode = el.dataset.mode, id = el.dataset.id;
      if (mode === "retry") return heal(id, "retry", "", "Retry the acquire ladder");
      if (mode === "id") {
        const kind = $("#heal-kind").value, value = $("#heal-value").value.trim();
        if (!value) return toast("Enter a DOI, an arXiv id, or a PDF URL");
        return heal(id, kind, value, `Set ${kind} ${value}`);
      }
      const text = $("#heal-text").value;
      if (text.trim().length < 200) return toast("Paste the paper's text, not a fragment");
      heal(id, "text", text, `Use ${text.length.toLocaleString()} pasted characters`);
    },
    "retry-failed": () => runTask("retry", "acadus-kb sync --retry-failed", (on) => api.retryFailed(on), () => setTimeout(route, 600)),
    promote: (el) => runTask("promote", `Complete and promote ${el.dataset.label}`,
      (on) => api.promote({ kind: el.dataset.kind, key: el.dataset.key }, on), () => setTimeout(route, 600)),
    "promote-all": () => runTask("promote", "acadus-kb promote", (on) => api.promote({}, on), () => setTimeout(route, 600)),
    "paste-add": () => { const t = $("#paste"); if (t) { stageLines(t.value); t.value = ""; } },
    unstage: (el) => { const [it] = S.staged.splice(+el.dataset.i, 1); api.unstage?.(it); refreshPlan(); },
    "clear-staged": () => { S.staged.forEach((it) => api.unstage?.(it)); S.staged = []; refreshPlan(); },
    dup: (el) => { S.dupChoice[el.dataset.origin] = el.dataset.value; paintDrop(); },
    near: (el) => { const o = el.dataset.origin; if (S.nearChoice[o] === el.dataset.value) delete S.nearChoice[o]; else S.nearChoice[o] = el.dataset.value; paintDrop(); },
    "near-choice": async (el) => {
      el.disabled = true;
      try {
        const r = await api.decideNear(el.dataset.id, el.dataset.key, el.dataset.choice);
        toast(el.dataset.choice === "reuse" ? (r.outcome === "approved" ? "Reused: the card is in this paper." : `Not reused: ${r.outcome}`) : "The next sync cards this paper with a model.");
        refreshMeta();
        route();
      } catch (e) { el.disabled = false; toast(e.message); }
    },
    "run-sync": () => {
      const items = S.staged;
      const decisions = {};
      for (const d of S.plan?.duplicates || []) if (!d.merges_into) decisions[d.origin] = dupChoice(d);
      for (const h of S.plan?.near_hits || []) if (S.nearChoice[h.origin]) decisions[`near:${h.origin}`] = S.nearChoice[h.origin];
      S.staged = []; S.plan = null; S.dupChoice = {}; S.nearChoice = {};
      S.job = { items, states: items.map(() => ({})), details: [], stageDetails: [], log: [], done: null };
      S.job.cancel = api.add(items, onJobEvent, decisions);
      renderRail();
      paintDrop();
    },
    "new-drop": () => { S.job = null; paintDrop(); renderRail(); },
    "stage-doi": (el) => { S.staged.push({ kind: "doi", label: el.dataset.doi, title: el.dataset.title }); refreshPlan(); location.hash = "#/drop"; },
    "ask-suggest": (el, e) => {
      e.preventDefault();
      const params = new URLSearchParams(location.hash.split("?")[1] || "");
      ask(el.dataset.q, params.get("about"));
    },
    "ask-saved": (el, e) => {
      e.preventDefault();
      const h = S.history?.[+el.dataset.i];
      if (!h) return;
      const tools = [];
      for (const ev of h.tools || []) {
        if (ev.type === "tool_use") tools.push({ name: ev.name, input: ev.input, pending: true });
        else Object.assign(tools.find((x) => x.pending && x.name === ev.name) || {}, { pending: false, summary: ev.summary, ms: ev.ms });
      }
      S.thread.push({ q: h.question, about: h.about, text: h.answer, tools, notice: null, result: h.result });
      route();
    },
    walk: (el) => {
      const path = (location.hash.replace(/^#\/traverse\/?/, "").split("/").filter(Boolean)).map(decodeURIComponent);
      location.hash = traverseHref([...path.slice(0, +el.dataset.col + 1), el.dataset.id]);
    },
  };
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (el && actions[el.dataset.action]) actions[el.dataset.action](el, e);
  });

  // Keyboard: "/" or cmd-k searches, 1 to 9 jump through the rail.
  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) { e.preventDefault(); S.palette ? closePalette() : openPalette(); return; }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const n = +e.key;
    if (n >= 1 && n <= navItems().length) location.hash = `#/${navItems()[n - 1][0]}`;
  });

  // Drag files anywhere.
  let dragDepth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  window.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (dragDepth++ === 0) overlay.insertAdjacentHTML("beforeend", `<div class="dragcover"><div><div class="mega">Drop to add</div><p class="lede" style="margin:20px auto 0;color:inherit">PDFs and .bib files go to inbox/</p></div></div>`);
  });
  window.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener("dragleave", (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $(".dragcover")?.remove(); } });
  window.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    $(".dragcover")?.remove();
    stageFiles(e.dataTransfer.files);
  });

  // Hover cards for any id.
  const peek = document.getElementById("peek");
  document.addEventListener("mouseover", (e) => {
    const a = e.target.closest("[data-peek]");
    if (!a) return;
    const id = a.dataset.peek, n = S.nodes.get(id);
    if (!n) return;
    const r = a.getBoundingClientRect();
    peek.innerHTML = `<div class="k">${esc(n.kind)}${n.year ? `, ${n.year}` : ""}${n.status ? `, ${esc(n.status)}` : ""}</div><div class="l">${esc(trunc(n.label, 200))}</div>
      ${n.kind === "claim" ? `<div class="k" style="margin-top:6px">${esc(trunc(labelOf(id.split("#")[0]), 80))}</div>` : ""}`;
    peek.hidden = false;
    const w = peek.offsetWidth;
    peek.style.left = `${Math.min(window.innerWidth - w - 12, Math.max(12, r.left))}px`;
    peek.style.top = `${r.bottom + 8 + peek.offsetHeight > window.innerHeight ? r.top - peek.offsetHeight - 8 : r.bottom + 8}px`;
  });
  document.addEventListener("mouseout", (e) => { if (e.target.closest("[data-peek]")) peek.hidden = true; });

  // Router ------------------------------------------------------------------
  const routes = [
    [/^$/, viewToday], [/^drop$/, viewDrop], [/^papers$/, viewPapers], [/^paper\/(.+)$/, viewPaper],
    [/^concepts$/, viewConcepts], [/^concept\/(.+)$/, viewConcept], [/^challenges$/, viewChallenges], [/^challenge\/(.+)$/, viewChallenge],
    [/^contradictions$/, viewContradictions], [/^traverse(?:\/(.*))?$/, viewTraverse], [/^ask$/, viewAsk], [/^review$/, viewReview],
    [/^x\/([a-z][a-z0-9-]*)(?:\/(.*))?$/, viewExt],
  ];
  async function route() {
    const raw = location.hash.replace(/^#\/?/, "");
    const [path, qs] = raw.split("?");
    const params = new URLSearchParams(qs || "");
    const token = ++S.token;
    const samePage = S.path === path;
    S.path = path;
    peek.hidden = true;
    if (S.palette) closePalette();
    renderRail();
    const hit = routes.find(([re]) => re.test(path));
    let out;
    try {
      // A record page of an upstream (paper, concept, challenge with ?layer=) reads that layer's labels and links within it.
      S.layer = /^(paper|concept|challenge)\//.test(path) ? params.get("layer") || null : null;
      S.nodes = S.localNodes;
      if (S.layer) S.nodes = new Map((await api.nodes({ layer: S.layer })).map((n) => [n.id, n]));
      out = hit ? await hit[1](path.match(hit[0]).slice(1), params) : `<h1 class="title">Nothing at ${esc(path)}</h1><a class="btn" href="#/">Back to today</a>`;
    } catch (err) {
      out = `<div class="eyebrow"><b>Error</b></div><h1 class="title">${esc(err.message)}</h1><a class="btn" href="#/">Back to today</a>`;
    }
    if (token !== S.token) return;
    const { html, mount } = typeof out === "string" ? { html: out } : out;
    main.innerHTML = `<div class="page">${html}</div>`;
    if (!samePage || !path.startsWith("traverse")) window.scrollTo(0, 0);
    phone?.layout(main);
    mount?.();
    phone?.restore();
  }

  function applyTheme() {
    const t = localStorage.getItem("acadus-theme") || "auto";
    if (t === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.dataset.theme = t;
  }

  // Take over from the stub api.js left for scripts that loaded first: the same object, now live.
  const AcadusExt = window.AcadusExt || {};
  const queued = (AcadusExt.pending || []).splice(0);
  Object.assign(AcadusExt, { register: registerExt, ui: { api, esc, enc, $, $$, sectionHead, link, toast, plural, trunc, human, fmtDate, ago, statusTag, can,
    md, inline, answerHtml, href, layerTag, quote, usd, paperShort, labelOf, kindOf, reload: () => route() } });
  window.AcadusExt = AcadusExt;
  queued.forEach(registerExt);

  applyTheme();
  window.addEventListener("hashchange", route);
  phone?.onChange(route);
  (HOSTED ? hostedInit() : Promise.resolve()).then(refreshMeta).then(route).then(() => { ready = true; });
})();
