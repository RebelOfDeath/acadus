// The Transcripts views of the ideation extension: the list of unpublished meeting transcripts (with the upload form) and the review
// page (speaker mapping, suggested redactions, redacting by selecting text or by turn, dropping turns, and the publish form with
// the agreement). Loaded before ideation.js, which registers these views and adds a link and a note to its own pages through
// window.AcadusIdeation. Everything it needs from the page comes through AcadusExt.ui, which exists only after app.js has run, so
// it is read inside the render functions. Every value from data goes through esc.
(() => {
  "use strict";
  const NAME = "ideation";
  const ui = () => window.AcadusExt.ui;
  const X = () => ui().api.x(NAME);
  const href = (id) => `#/x/${NAME}/transcript/${encodeURIComponent(id)}`;
  const sessionHref = (id) => `#/x/${NAME}/session/${encodeURIComponent(id)}`;
  const LIST = `#/x/${NAME}/transcripts`;
  const clock = (s) => (s == null ? "" : `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
  const chars = (text, i) => [...text.slice(0, i)].length;                 // a UTF-16 offset of the page as the server counts: in characters

  // Runs an action from a button and redraws the page; a review page comes back at the same scroll position.
  async function act(el, fn, done) {
    const { toast, reload } = ui();
    el.disabled = true;
    try {
      const out = await fn();
      const msg = typeof done === "function" ? done(out) : done;
      if (msg) toast(msg);
      const root = document.getElementById("ix-root");
      if (root && root.dataset.id) sessionStorage.setItem(`tr-y:${root.dataset.id}`, String(window.scrollY));
      reload();
    } catch (e) {
      el.disabled = false;
      ui().toast(e.message);
    }
  }
  const listen = (root, handlers) => root.addEventListener("click", (e) => {
    const el = e.target.closest("[data-tr]");
    if (el && root.contains(el) && handlers[el.dataset.tr]) { e.preventDefault(); handlers[el.dataset.tr](el, e); }
  });
  const may = (can, a) => !can || !can[a] || can[a].allowed !== false;
  const why = (can, a) => (may(can, a) ? "" : can[a].reason || "");

  const STATUS = { unmapped: "ghost", ready: "signal", published: "ghost" };
  const statusTag = (s) => `<span class="tag ${STATUS[s] || "ghost"}">${ui().esc(s)}</span>`;

  // The list --------------------------------------------------------------------------------------
  async function viewTranscripts() {
    const { esc, plural, ago } = ui();
    const res = await X().get("/transcripts");
    const rows = res.transcripts;
    return {
      html: `<div id="ix-root">
        <div class="eyebrow"><b>Transcripts</b><span>transcripts/ (private)</span><span>${plural(rows.length, "transcript")}</span></div>
        <h1 class="title">Meeting transcripts</h1>
        <p class="lede">Import a recording's transcript, say who spoke, cut what should not be kept, and publish it as a session. Until you publish,
          it stays in a folder that git, the index, snapshots, and every other reader never see. ${res.shared ? "On this shared knowledge base only you and the maintainers can see what you import." : ""}</p>
        <form class="ix-new" id="tr-upload" style="max-width:640px">
          <label class="field"><span class="label">Transcript file</span><input type="file" name="file" accept=".vtt,.srt,.txt,.json" required></label>
          <label class="field"><span class="label">Title</span><input type="text" name="title" maxlength="200" placeholder="the file name"></label>
          <label class="field"><span class="label">Format</span><select name="format"><option value="">from the file</option>
            <option>vtt</option><option>srt</option><option>txt</option><option>json</option></select></label>
          <div class="ix-bar"><button class="btn signal" type="submit">Import</button><span class="loc">WebVTT, SRT, text with "Name: ..." lines, or JSON</span></div>
        </form>
        <div class="ix-list">${rows.map((r) => `<div class="ix-row srow">
          <div><a class="t" href="${href(r.id)}">${esc(r.title)}</a><div class="s">imported by ${esc(r.imported_by)}</div></div>
          ${statusTag(r.state)}<span class="ver">${plural(r.turns, "turn")}</span>
          <span class="loc">${r.unmapped ? `${plural(r.unmapped, "speaker")} to map` : "every speaker mapped"}, ${plural(r.suggestions_pending, "suggestion")}</span>
          <span class="when">${esc(ago(r.imported_at))}</span></div>`).join("") || `<p class="empty" style="padding:20px 0">No transcripts waiting for review.</p>`}</div></div>`,
      mount() {
        document.getElementById("tr-upload")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const btn = e.target.querySelector("button[type=submit]");
          btn.disabled = true;
          try {
            const fd = new FormData(e.target);
            const headers = {};
            const me = await ui().api.me().catch(() => null);
            if (me && me.csrf_token) headers["x-csrf-token"] = me.csrf_token;
            const r = await fetch(`api/x/${NAME}/transcripts`, { method: "POST", body: fd, headers, credentials: "same-origin" });
            const d = await r.json().catch(() => ({ error: r.statusText }));
            if (!r.ok) throw new Error(d.error || r.statusText);
            location.hash = href(d.transcript);
          } catch (err) { btn.disabled = false; ui().toast(err.message); }
        });
      },
    };
  }

  // The review page ---------------------------------------------------------------------------------
  // A turn's raw text cut into segments at every redaction and suggestion boundary; each segment knows its offset, whether a
  // redaction covers it, and which pending suggestions lie over it, so a selection maps back to offsets in the turn's text.
  function segments(turn, redactions, suggestions) {
    const text = turn.text, cps = [...text];
    const cuts = redactions.filter((r) => r.kind === "span" && r.turn === turn.n);
    const sugs = suggestions.filter((s) => s.turn === turn.n && s.state === "pending");
    const marks = new Set([0, cps.length]);
    for (const x of [...cuts, ...sugs]) { marks.add(x.start); marks.add(x.end); }
    const at = [...marks].filter((m) => m >= 0 && m <= cps.length).sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < at.length - 1; i++) {
      const [a, b] = [at[i], at[i + 1]];
      out.push({ a, b, text: cps.slice(a, b).join(""), cut: cuts.filter((r) => r.start <= a && b <= r.end).map((r) => r.id),
        sug: sugs.filter((s) => s.start <= a && b <= s.end) });
    }
    return out;
  }
  function turnHtml(t, v, writable) {
    const { esc } = ui();
    const segs = segments(t, v.redaction_list, v.suggestion_list).map((s) => {
      const cls = [s.cut.length ? "tr-cut" : "", s.sug.length ? "tr-sugg" : ""].filter(Boolean).join(" ");
      const title = s.cut.length ? `redacted: ${s.cut.join(", ")}` : s.sug.length ? s.sug.map((x) => x.why).join("; ") : "";
      const inner = esc(s.text);
      return cls ? `<span class="${cls}" data-off="${s.a}" title="${esc(title)}">${inner}</span>` : `<span data-off="${s.a}">${inner}</span>`;
    }).join("");
    const speaker = t.n === 0 ? "" : t.speaker ? `<span class="tag ghost">${esc(t.speaker)}</span>` : `<span class="tag ix-warn">not mapped</span>`;
    const chips = t.redactions.map((id) => {
      const r = v.redaction_list.find((x) => x.id === id);
      return `<button class="tag ghost" data-tr="undo" data-id="${esc(id)}"${writable ? "" : " disabled"} title="Take this back">${r && r.kind === "drop-turn" ? "dropped" : "cut"} ${esc(id)} &times;</button>`;
    }).join("");
    return `<article class="ix-turn tr-turn${t.dropped ? " tr-dropped" : ""}" id="tr-turn-${t.n}" data-n="${t.n}">
      <div class="ix-who"><span class="n">${esc(t.n)}</span>${esc(t.label)}<span class="at">${esc(clock(t.start))}</span><div style="margin-top:6px">${speaker}</div></div>
      <div><p class="ix-said tr-text" data-n="${t.n}">${segs}</p>
        <div class="ix-bar tr-bar"><button class="btn small" data-tr="redact-sel" data-n="${t.n}" disabled${writable ? "" : " disabled"}>Redact selection</button>
          <button class="btn small" data-tr="redact-turn" data-n="${t.n}"${writable ? "" : " disabled"}>Redact the whole text</button>
          ${t.n === 0 ? "" : `<button class="btn small" data-tr="drop-turn" data-n="${t.n}"${writable && !t.dropped ? "" : " disabled"}>Drop turn</button>`}${chips}</div></div></article>`;
  }
  async function viewTranscript({ rest }) {
    const { esc, enc, plural } = ui();
    const id = decodeURIComponent(rest);
    const v = await X().get(`/transcripts/${enc(id)}`);
    const published = v.state === "published";
    const writable = may(v.can, "transcript-review") && !published;
    const pending = v.suggestion_list.filter((s) => s.state === "pending");
    const labelRows = v.label_list.map((l) => `<div class="edge tr-label" data-label="${esc(l.label)}">
      <span class="rel">${esc(l.label)}</span><span class="muted">${plural(l.turns, "turn")}</span>
      ${l.mapped ? `<span class="tag signal">${esc(l.speaker || l.mapped)}</span>` : `<span class="tag ix-warn">not mapped</span>`}
      <input type="text" class="tr-to" placeholder="email or name" value="${l.mapped && l.mapped !== "external" && l.mapped !== "unknown" ? esc(l.mapped) : ""}" aria-label="Person for ${esc(l.label)}"${writable ? "" : " disabled"}>
      <button class="btn small" data-tr="map-person"${writable ? "" : " disabled"}>Set person</button>
      <button class="btn small" data-tr="map-external"${writable ? "" : " disabled"}>External</button>
      <button class="btn small" data-tr="map-unknown"${writable ? "" : " disabled"}>Unknown</button></div>`).join("");
    const likeCount = (s) => pending.filter((x) => x.kind === s.kind && x.text === s.text).length;
    const suggRows = pending.map((s) => `<div class="ix-sugg" data-sid="${esc(s.id)}">
      <div class="row-meta"><span class="tag ghost">${s.turn === 0 ? "title" : `turn ${esc(s.turn)}`}</span><span class="tag ghost">${esc(s.kind)}</span><code>${esc(s.text)}</code></div>
      <p class="loc tr-help">${esc(s.why)}</p>
      <div class="ix-bar"><button class="btn small primary" data-tr="accept" data-id="${esc(s.id)}"${writable ? "" : " disabled"}>Redact it</button>
        <button class="btn small" data-tr="ignore" data-id="${esc(s.id)}"${writable ? "" : " disabled"}>Keep it</button>
        ${likeCount(s) > 1 ? `<button class="btn small primary" data-tr="accept-like" data-id="${esc(s.id)}"${writable ? "" : " disabled"}>Redact all ${likeCount(s)} like this</button>
          <button class="btn small" data-tr="ignore-like" data-id="${esc(s.id)}"${writable ? "" : " disabled"}>Keep all ${likeCount(s)}</button>` : ""}
        <a class="btn small" href="#tr-turn-${esc(s.turn)}">Go to ${s.turn === 0 ? "the title" : "the turn"}</a></div></div>`).join("");
    const left = v.unmapped_labels;
    const block = !may(v.can, "transcript-publish") ? why(v.can, "transcript-publish") : left.length ? `Map every speaker first: ${left.join(", ")}.`
      : pending.length ? `Decide every suggested redaction first (${plural(pending.length, "suggestion")} pending).` : "";
    return {
      html: `<div id="ix-root" data-id="${esc(id)}">
        <header class="record-head ix-head">
          <div class="eyebrow"><b>Transcript</b><button class="copy" data-action="copy" data-text="${esc(id)}">${esc(id)}</button>
            <span>${esc(v.format)}</span><span>${esc(plural(v.turns, "turn"))}</span><span>imported by ${esc(v.imported_by)}</span></div>
          <h1 class="title wide">${esc(v.title)}</h1>
          <div class="ix-note">Kept in transcripts/${esc(id)}/ on the machine that runs this knowledge base. Git ignores it, the index and snapshots leave it out, and only ${esc(v.imported_by)} and the maintainers can open this page.</div>
          <div class="actions"><a class="btn" href="${LIST}">All transcripts</a>${statusTag(v.state)}
            ${published ? `<span class="loc">published as <a href="${sessionHref(v.published.session)}">${esc(v.published.session)}</a>; the raw folder was kept</span>` : ""}</div>
        </header>
        <section class="section">${ui().sectionHead("Speakers", plural(v.label_list.length, "label"), true)}
          <p class="loc tr-help">Map each label to a person (an email, or a name you give), to External (shown as External 1, External 2), or to Unknown. Publishing needs every label mapped.</p>${labelRows}</section>
        <section class="section">${ui().sectionHead("Suggested redactions", plural(pending.length, "suggestion"))}
          <p class="loc tr-help">Email addresses, phone numbers, URLs that carry credentials or a token, and the names of external speakers. Nothing is cut until you accept it.</p>
          ${suggRows || `<p class="empty">No suggestions waiting.</p>`}
          ${v.redact_model_enabled && writable ? `<div class="ix-bar"><button class="btn" data-tr="model">Ask the model for more suggestions</button>
            <span class="loc">sends the text to the model provider with your accepted redactions applied and dropped turns left out; it only suggests</span></div>` : ""}</section>
        <section class="section">${ui().sectionHead("Title", "of the session")}
          <p class="loc tr-help">The title is reviewed like a turn: names and addresses in it are suggested too. Set a new one with the publish form.</p>
          <div class="ix-thread">${turnHtml(v.title_turn, v, writable)}</div></section>
        <section class="section">${ui().sectionHead("Turns", plural(v.turn_list.length, "turn"))}
          <p class="loc tr-help">Select text in a turn and press Redact selection to replace it with [redacted]. Struck-through text is already cut; highlighted text is a suggestion.</p>
          <div class="ix-thread" id="tr-thread">${v.turn_list.map((t) => turnHtml(t, v, writable)).join("")}</div></section>
        ${published ? "" : `<section class="section">${ui().sectionHead("Publish", "")}
          <form class="ix-new tr-publish" id="tr-publish" style="max-width:640px">
            <label class="field"><span class="label">Session title</span><input type="text" name="title" maxlength="200" value="${esc(v.title)}"></label>
            <label class="check"><input type="checkbox" name="agreed"> The people in this meeting agreed to this transcript being kept in this knowledge base${v.shared ? ", where every reader can read it" : ""}. This is recorded with your name.</label>
            <label class="check"><input type="checkbox" name="keep_raw"> Keep the raw transcript folder after publishing</label>
            <div class="ix-bar"><button class="btn signal" type="submit" ${block ? "disabled" : ""}>Publish as a session</button>
              <button class="btn" type="button" data-tr="discard"${may(v.can, "transcript-discard") ? "" : " disabled"}>Discard this transcript</button>
              ${block ? `<span class="why">${esc(block)}</span>` : `<span class="loc">${plural(v.redactions, "redaction")} and ${plural(v.dropped_turns, "dropped turn")} will be applied.</span>`}</div></form></section>`}
      </div>`,
      mount() { mountReview(id, v, writable); },
    };
  }

  // The selection in a turn, as offsets in characters of the turn's raw text, or null. A boundary on the turn's own element
  // (triple-click selects the paragraph, and its end can be the start of the next block) maps to the start or end of the text.
  const turnOf = (v, n) => (n === 0 ? v.title_turn : v.turn_list[n - 1]);
  function selectionIn(v) {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const r = sel.getRangeAt(0);
    const hostOf = (node) => (node.nodeType === 3 ? node.parentElement : node).closest?.(".tr-text") || null;
    const a = hostOf(r.startContainer), b = hostOf(r.endContainer);
    const host = a || b;
    if (!host || (a && b && a !== b)) return null;
    const total = [...turnOf(v, +host.dataset.n).text].length;
    const off = (node, o, isEnd) => {
      if (!hostOf(node)) return isEnd ? total : 0;                       // the boundary lies outside the turn's text: the selection runs on past it
      if (node === host) return o === 0 ? 0 : total;                    // on the element itself: before its first child or after its last
      const seg = (node.nodeType === 3 ? node.parentElement : node).closest("[data-off]");
      if (!seg) return isEnd ? total : 0;
      const base = +seg.dataset.off;
      if (node.nodeType === 3) return base + chars(seg.textContent, o);
      return o ? base + [...seg.textContent].length : base;           // a boundary between elements: before or after the segment
    };
    const s = off(r.startContainer, r.startOffset, false), e = off(r.endContainer, r.endOffset, true);
    return e <= s ? null : { turn: +host.dataset.n, start: s, end: e };
  }
  function mountReview(id, v, writable) {
    const { enc, toast } = ui();
    const root = document.getElementById("ix-root");
    const y = +sessionStorage.getItem(`tr-y:${id}`) || 0;
    sessionStorage.removeItem(`tr-y:${id}`);
    if (y) requestAnimationFrame(() => window.scrollTo(0, y));
    const redact = (body) => X().post(`/transcripts/${enc(id)}/redact`, body);
    const mapTo = (el, to) => X().put(`/transcripts/${enc(id)}/map`, { label: el.closest(".tr-label").dataset.label, to });
    const onSelect = () => {
      const s = writable ? selectionIn(v) : null;
      root.querySelectorAll("[data-tr=redact-sel]").forEach((b) => { b.disabled = !s || s.turn !== +b.dataset.n; });
    };
    document.addEventListener("selectionchange", onSelect);
    window.addEventListener("hashchange", () => document.removeEventListener("selectionchange", onSelect), { once: true });
    listen(root, {
      "map-person": (el) => {
        const to = el.closest(".tr-label").querySelector(".tr-to").value.trim();
        if (!to) return toast("Type an email or a name first.");
        act(el, () => mapTo(el, to), "Mapped");
      },
      "map-external": (el) => act(el, () => mapTo(el, "external"), "Mapped to External"),
      "map-unknown": (el) => act(el, () => mapTo(el, "unknown"), "Mapped to Unknown"),
      accept: (el) => act(el, () => redact({ accept: el.dataset.id }), "Redacted"),
      "accept-like": (el) => act(el, () => redact({ accept_all_like: el.dataset.id }), (r) => `Redacted ${r.decided.length} occurrences`),
      "ignore-like": (el) => act(el, () => redact({ ignore_all_like: el.dataset.id }), (r) => `Kept ${r.decided.length} occurrences`),
      ignore: (el) => act(el, () => redact({ ignore: el.dataset.id }), "Kept"),
      undo: (el) => act(el, () => redact({ undo: el.dataset.id }), "Taken back"),
      "drop-turn": (el) => act(el, () => redact({ drop_turn: +el.dataset.n }), "Turn dropped"),
      "redact-turn": (el) => act(el, () => redact({ turn: +el.dataset.n }), "Redacted"),
      "redact-sel": (el) => {
        const s = selectionIn(v);
        if (!s) return toast("Select some text in the turn first.");
        act(el, () => redact(s), "Redacted");
      },
      model: async (el) => {
        el.disabled = true;
        try {
          const plan = await X().post(`/transcripts/${enc(id)}/suggest`, { plan: true });
          if (!confirm(`Ask ${plan.model} about ${plan.batches} batch(es)? Estimated $${plan.estimate_usd.toFixed(3)} (limit $${plan.budget_usd.toFixed(2)}). The text is sent to the model provider with your accepted redactions applied and dropped turns left out. It only suggests; nothing is cut.`)) { el.disabled = false; return; }
          // The run streams like a recap: one `ideation` event ends it (or an `error`), and the page reloads only then.
          const start = await X().post(`/transcripts/${enc(id)}/suggest`, {});
          el.textContent = "Asking the model...";
          const fail = (why) => { el.disabled = false; el.textContent = "Ask the model for more suggestions"; toast(why); };
          ui().api.stream(start.id, (ev) => {
            if (ev.type === "error") return fail(`The model pass failed: ${ev.text || "no reason given"}`);
            if (ev.type !== "ideation") return;
            if (ev.status !== "success") return fail(`The model pass failed: ${ev.error || ev.reason || "no reason given"}`);
            toast(`The model added ${ev.added} suggestion(s)`);
            for (const n of ev.notes || []) toast(n);
            ui().reload();
          }, () => { toast("The model pass was interrupted; looking at the transcript again."); ui().reload(); });
        } catch (e) { el.disabled = false; toast(e.message); }
      },
      discard: async (el) => {
        if (!confirm("Delete this transcript's folder? This cannot be undone.")) return;
        el.disabled = true;
        try { await X().post(`/transcripts/${enc(id)}/discard`, {}); toast("Discarded"); location.hash = LIST; }
        catch (e) { el.disabled = false; toast(e.message); }
      },
    });
    document.getElementById("tr-publish")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.target.elements, btn = e.target.querySelector("button[type=submit]");
      if (!f.agreed.checked) return toast("Tick the box to say the people in the meeting agreed.");
      btn.disabled = true;
      try {
        const r = await X().post(`/transcripts/${enc(id)}/publish`, { participants_agreed: true, keep_raw: f.keep_raw.checked, title: f.title.value });
        location.hash = sessionHref(r.session);
      } catch (err) { btn.disabled = false; toast(err.message); }
    });
  }

  // What ideation.js uses on its own pages -------------------------------------------------------------------
  const sessionNote = (rec) => {
    const fm = rec.frontmatter || {};
    if (fm.kind !== "transcript") return "";
    const { esc, fmtDate } = ui(), s = fm.source || {}, c = fm.consent || {};
    return `<div class="ix-note tr-note">From a meeting transcript (${esc(s.format || "")}), imported by ${esc(s.imported_by || "")}. ${esc(s.redactions ?? 0)} redaction(s), ${esc(s.dropped_turns ?? 0)} dropped turn(s).
      The people in the meeting agreed to its being kept here, as ${esc(c.by || "someone")} said on ${esc(fmtDate(c.at))}. External 1, External 2, and unknown speakers are not people of this knowledge base.</div>`;
  };
  window.AcadusIdeation = { views: { transcripts: viewTranscripts, transcript: viewTranscript }, sessionNote,
    sessionsLink: () => `<a class="btn" href="${LIST}">Meeting transcripts</a>` };
})();
