// acadus-kb org server pages: the knowledge base switcher, the person's tokens, and the admin pages (users, groups, KBs, grants,
// the audit log). Hash routes under /, the same stylesheet as the KB pages. Every change sends the CSRF token from /api/me.
(() => {
  "use strict";
  const phone = window.AcadusPhone;     // phone.js, the layout for small screens
  const main = document.getElementById("main");
  const rail = document.getElementById("rail");
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const enc = encodeURIComponent;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const fmtDate = (d) => { if (!d) return ""; const [y, m, day] = d.slice(0, 10).split("-"); return `${+day} ${MONTHS[+m - 1]} ${y}`; };
  const fmtTime = (d) => (d ? `${fmtDate(d)} ${d.slice(11, 16)}` : "");
  const plural = (n, w, pl = `${w}s`) => `${n} ${n === 1 ? w : pl}`;
  const ROLES = ["reader", "contributor", "maintainer", "owner"];
  let me = null;

  function toast(msg) {
    const d = document.createElement("div");
    d.textContent = msg;
    $("#toast").append(d);
    setTimeout(() => d.remove(), 3400);
  }
  async function j(path, opts = {}) {
    const headers = { "content-type": "application/json" };
    if (opts.method && opts.method !== "GET" && me?.csrf_token) headers["x-csrf-token"] = me.csrf_token;
    const r = await fetch(path, { credentials: "same-origin", ...opts, headers });
    const d = await r.json().catch(() => ({ error: r.statusText }));
    if (!r.ok) throw new Error(d.error || r.statusText);
    return d;
  }
  const send = (method, path, body) => j(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const sectionHead = (title, count = "", thin = false) =>
    `<div class="section-head${thin ? " thin" : ""}"><h2>${esc(title)}</h2><span class="count">${count}</span></div>`;
  const roleTag = (r) => `<span class="tag ${["owner", "maintainer"].includes(r) ? "fill" : "ghost"}">${esc(r)}</span>`;
  const options = (items, cur) => items.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(l)}</option>`).join("");

  // Rail ------------------------------------------------------------------
  const NAV = [["", "Knowledge bases"], ["tokens", "My tokens"], ["ledger", "Ledger"]];
  const ADMIN_NAV = [["admin/users", "Users"], ["admin/groups", "Groups"], ["admin/kbs", "Hosted KBs"], ["admin/grants", "Grants"],
    ["admin/audit", "Audit log"]];
  const NOTES = { "admin/users": "Who can sign in", "admin/groups": "Teams and their members", "admin/kbs": "Create and export", "admin/grants": "Who may open what", "admin/audit": "Every change" };
  function phoneShell(cur, theme) {
    const item = ([p, label]) => ({ href: `/#/${p}`, label, note: NOTES[p], current: cur === p });
    const out = me.via === "session" ? `<form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${esc(me.csrf_token)}"><button class="ph-row ph-link">Sign out</button></form>` : "";
    return { name: "", back: null, tabs: NAV.map(([p], i) => ({ href: `/#/${p}`, label: ["Home", "Tokens", "Ledger"][i], icon: ["papers", "key", "ledger"][i], current: cur === p })),
      groups: [...(me.admin ? [{ title: "Admin", open: true, items: ADMIN_NAV.map(item) }] : []),
        { html: `<button class="ph-row ph-link" data-action="theme"><span>Theme</span><span>${esc(theme)}</span></button>${out}<p>${esc(me.email)}</p>` }] };
  }
  function renderRail(cur) {
    const nav = [...NAV, ...(me.admin ? ADMIN_NAV : [])];
    const theme = localStorage.getItem("acadus-theme") || "auto";
    rail.innerHTML = `
      <a class="brand" href="/"><span class="word">Acadus<span>.</span></span><span class="kbname">org server</span></a>
      <div class="navs">${nav.map(([p, w], i) => `${i === NAV.length ? `<div class="nav-group label">Admin</div>` : ""}<a class="nav" href="/#/${p}"${cur === p ? ' aria-current="page"' : ""}>
        <span class="n">${String(i + 1).padStart(2, "0")}</span><span class="w">${esc(w)}</span></a>`).join("")}</div>
      <div class="rail-foot">
        <div>Signed in as</div><div class="ok">${esc(me.email)}</div>
        <div>${me.admin ? "server admin" : "member"}, ${esc(me.mode)} sign-in</div>
        ${me.via === "session" ? `<form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${esc(me.csrf_token)}"><button>sign out</button></form>` : ""}
        <div><button data-action="theme">theme: ${theme}</button></div>
      </div>`;
    phone?.shell(phoneShell(cur, theme));
  }

  // Knowledge bases ----------------------------------------------------------
  function viewKbs() {
    const kbs = me.kbs;
    const shared = kbs.filter((k) => k.kind === "shared").length;
    return `
      <div class="eyebrow"><b>Org server</b><span>${esc(me.email)}</span><span>${plural(kbs.length, "knowledge base")}, ${shared} shared</span></div>
      <h1 class="title">Knowledge bases</h1>
      <p class="lede">The knowledge bases you can open, with your role on each. Your reading status and notes in a shared one are yours alone.</p>
      <section class="section">${kbs.length ? `<div class="kblist">${kbs.map((k) => `<a class="kbrow" href="/kb/${enc(k.slug)}/">
        <span class="tag ${k.kind === "shared" ? "fill" : "ghost"}">${esc(k.kind)}</span>
        <span><span class="t">${esc(k.name)}</span><span class="loc">/kb/${esc(k.slug)}/</span></span>
        <span class="tag ${["owner", "maintainer"].includes(k.role) ? "signal" : "ghost"}">${esc(k.role)}</span>
        <span class="link-arrow">open</span></a>`).join("")}</div>`
        : `<p class="empty" style="padding:20px 0">No knowledge base is shared with you yet. Ask an admin for a grant.</p>`}</section>`;
  }

  // Tokens -------------------------------------------------------------------
  async function viewTokens() {
    const { tokens } = await j("/api/tokens");
    const live = tokens.filter((t) => !t.revoked_at && (!t.expires_at || t.expires_at > new Date().toISOString()));
    const state = (t) => t.revoked_at ? `<span class="tag strike">revoked</span>` : t.expires_at && t.expires_at <= new Date().toISOString()
      ? `<span class="tag ghost">expired</span>` : `<span class="tag fill">live</span>`;
    const origin = location.origin;
    const kb = me.kbs[0]?.slug || "<slug>";
    return `
      <div class="eyebrow"><b>Tokens</b><span>for the CLI, MCP clients, and the plugin</span><span>${plural(live.length, "live token")}</span></div>
      <h1 class="title">My tokens</h1>
      <p class="lede">A token acts as you, with your roles. Limit it to one knowledge base and to reading where you can.</p>
      <section class="section">${sectionHead("New token", "shown once, when it is created")}
        <div class="form-grid">
          <label class="field"><span class="label">Name</span><input id="t-name" placeholder="laptop" autocomplete="off"></label>
          <label class="field"><span class="label">Knowledge base</span><select id="t-kb">${options([["", "every one you can read"], ...me.kbs.map((k) => [k.slug, k.name])], "")}</select></label>
          <label class="field"><span class="label">Expires after, days</span><input id="t-days" type="number" min="1" max="365" value="90"></label>
          <label class="field check"><input id="t-ro" type="checkbox"><span>Read only: GET requests, no write tools</span></label>
          <button class="btn primary" data-action="token-create">Create token</button>
        </div>
        <div id="t-new"></div>
      </section>
      <section class="section">${sectionHead("Your tokens", plural(tokens.length, "token"))}
        <table class="table"><thead><tr><th>Name</th><th>Token</th><th>Scope</th><th>Mode</th><th>Expires</th><th>Last used</th><th>State</th><th></th></tr></thead><tbody>
        ${tokens.map((t) => `<tr><td class="t">${esc(t.name || "unnamed")}</td><td class="mono">${esc(t.prefix)}…</td>
          <td>${t.kb ? `<span class="tag ghost">${esc(t.kb)}</span>` : `<span class="muted">every KB</span>`}</td>
          <td class="mono">${t.read_only ? "read only" : "read, write"}</td><td class="mono">${fmtDate(t.expires_at)}</td>
          <td class="mono">${t.last_used_at ? fmtTime(t.last_used_at) : "never"}</td><td>${state(t)}</td>
          <td>${t.revoked_at ? "" : `<button class="btn small" data-action="token-revoke" data-id="${t.id}">Revoke</button>`}</td></tr>`).join("")
          || `<tr><td colspan="8"><p class="empty">No tokens yet.</p></td></tr>`}
        </tbody></table>
      </section>
      <section class="section">${sectionHead("Connect an agent", "MCP over HTTP, one endpoint per knowledge base", true)}
        <div class="snippet"><span class="label">Claude Code</span><pre>claude mcp add --transport http acadus-${esc(kb)} ${esc(origin)}/kb/${esc(kb)}/mcp \\
  --header "Authorization: Bearer $ACADUS_PAT"</pre></div>
        <div class="snippet"><span class="label">Codex, ~/.codex/config.toml</span><pre>[mcp_servers.acadus-${esc(kb)}]
url = "${esc(origin)}/kb/${esc(kb)}/mcp"
bearer_token_env_var = "ACADUS_PAT"</pre></div>
      </section>`;
  }

  // Ledger: who paid for cards, what reuse saved --------------------------------------
  const usd = (x) => `$${(x || 0).toFixed(2)}`;
  async function viewLedger(params) {
    const by = params.get("by") || "kb", kb = params.get("kb") || "", days = params.get("days") || "";
    const q = new URLSearchParams(Object.entries({ by, kb, days }).filter(([, v]) => v));
    const d = await j(`/api/ledger${q.toString() ? `?${q}` : ""}`);
    const link = (patch) => {
      const p = new URLSearchParams(Object.entries({ by, kb, days, ...patch }).filter(([, v]) => v));
      return `/#/ledger${p.toString() ? `?${p}` : ""}`;
    };
    const scope = { own: "your own cards", maintained: "your own cards and every card in the KBs you maintain", all: "every card on the server" }[d.scope];
    const t = d.total;
    const stat = (n, what, sub, hot) => `<div class="stat${hot ? " hot" : ""}"><span class="num">${n}</span><span class="what">${what}</span><span class="sub">${sub}</span></div>`;
    const heads = { user: "Person", kb: "Knowledge base", day: "Day", producer: "Card producer" };
    return `
      <div class="eyebrow"><b>Ledger</b><span>${esc(scope)}</span><span>${days ? `last ${plural(+days, "day")}` : "all time"}</span></div>
      <h1 class="title">Cards and savings</h1>
      <p class="lede">The first person to card a paper pays; the cache lets everyone after that reuse the card. A reuse saves what the cached card cost.</p>
      <div class="stats">
        ${stat(t.cards_paid, "Cards paid", usd(t.card_usd))}
        ${stat(t.cards_reused, "Cards reused", "from the cache")}
        ${stat(usd(t.saved_usd), "Saved", "by reuse and kept cards", t.saved_usd > 0)}
        ${stat(t.cards_retained, "Kept", "after a text change")}
        ${stat(d.mine.cards_paid, "Your cards", `${usd(d.mine.card_usd)} paid, ${usd(d.mine.saved_usd)} saved`)}
      </div>
      <div class="filters"><span class="label">Group by</span>
        ${["kb", "user", "day", "producer"].map((g) => `<a class="opt" href="${link({ by: g })}" aria-pressed="${by === g}">${g === "kb" ? "knowledge base" : g === "user" ? "person" : g === "producer" ? "card producer" : "day"}</a>`).join("")}
        <span class="label" style="margin-left:24px">Period</span>
        ${[["", "all time"], ["7", "7 days"], ["30", "30 days"]].map(([v, l]) => `<a class="opt" href="${link({ days: v })}" aria-pressed="${days === v}">${l}</a>`).join("")}</div>
      <section class="section">${sectionHead(`By ${heads[by].toLowerCase()}`, plural(d.rows.length, "row"))}
        <table class="table"><thead><tr><th>${heads[by]}</th><th>Cards paid</th><th>Paid for</th><th>Reused</th><th>Kept</th><th>Saved</th></tr></thead><tbody>
        ${d.rows.map((r) => `<tr><td class="t">${esc(r.key)}</td><td>${r.cards_paid}</td><td class="mono">${usd(r.card_usd)}</td><td>${r.cards_reused}</td>
          <td>${r.cards_retained}</td><td class="mono">${usd(r.saved_usd)}</td></tr>`).join("") || `<tr><td colspan="6"><p class="empty">Nothing yet. Cards that a sync pays for, and cards it reuses, appear here.</p></td></tr>`}
        </tbody></table></section>`;
  }

  // Admin: users ---------------------------------------------------------------
  async function viewUsers() {
    const { users } = await j("/api/admin/users");
    return `
      <div class="eyebrow"><b>Admin</b><span>users</span><span>${plural(users.length, "person", "people")}</span></div>
      <h1 class="title">Users</h1>
      <section class="section">${sectionHead("Add a user", "accounts are also created at first sign-in")}
        <div class="form-grid">
          <label class="field"><span class="label">Email</span><input id="u-email" placeholder="name@example.org" autocomplete="off"></label>
          <label class="field"><span class="label">Name</span><input id="u-name" autocomplete="off"></label>
          <label class="field check"><input id="u-admin" type="checkbox"><span>Server admin</span></label>
          <button class="btn primary" data-action="user-add">Add</button>
        </div></section>
      <section class="section">${sectionHead("Everyone", plural(users.length, "account"))}
        <table class="table"><thead><tr><th>Email</th><th>Name</th><th>Admin</th><th>Groups</th><th>Last sign-in</th><th></th></tr></thead><tbody>
        ${users.map((u) => `<tr><td class="t">${esc(u.email)}</td><td>${esc(u.name)}</td>
          <td>${u.admin ? `<span class="tag fill">${u.configured_admin ? "server.toml" : "admin"}</span>` : ""}</td>
          <td>${u.groups.map((g) => `<span class="tag ghost">${esc(g)}</span>`).join(" ")}</td>
          <td class="mono">${u.last_login_at ? fmtTime(u.last_login_at) : "never"}</td>
          <td class="row-meta">${u.configured_admin ? "" : `<button class="btn small" data-action="user-admin" data-email="${esc(u.email)}" data-value="${u.admin_flag ? "off" : "on"}">${u.admin_flag ? "Remove admin" : "Make admin"}</button>`}
            ${u.email === me.email ? "" : `<button class="btn small" data-action="user-delete" data-email="${esc(u.email)}">Delete</button>`}</td></tr>`).join("")}
        </tbody></table></section>`;
  }

  // Admin: groups --------------------------------------------------------------
  async function viewGroups() {
    const { groups } = await j("/api/admin/groups");
    const kids = new Map();
    for (const g of groups) (kids.get(g.parent || "") || kids.set(g.parent || "", []).get(g.parent || "")).push(g);
    const rows = [];
    const walk = (g, depth) => {
      rows.push(`<div class="gnode${depth ? "" : " root"}" style="padding-left:${depth * 28}px">
        <div><span class="l">${esc(g.name)}</span>${g.description ? `<span class="al">${esc(g.description)}</span>` : ""}
          <div class="members">${g.members.map((m) => `<span class="tag ghost">${esc(m)} <button class="x" data-action="member-remove" data-group="${esc(g.name)}" data-email="${esc(m)}" aria-label="Remove ${esc(m)}">×</button></span>`).join(" ")
            || `<span class="muted">no direct members</span>`}</div></div>
        <div class="gact">
          <span class="field inline"><input placeholder="add member email" data-member="${esc(g.name)}" autocomplete="off"><button class="btn small" data-action="member-add" data-group="${esc(g.name)}">Add</button></span>
          <span class="field inline"><select data-parent="${esc(g.name)}">${options([["", "top level"], ...groups.filter((x) => x.name !== g.name).map((x) => [x.name, `under ${x.name}`])], g.parent || "")}</select><button class="btn small" data-action="group-parent" data-group="${esc(g.name)}">Move</button></span>
          <button class="btn small" data-action="group-delete" data-group="${esc(g.name)}">Delete</button>
        </div></div>`);
      for (const k of (kids.get(g.name) || []).sort((a, b) => a.name.localeCompare(b.name))) walk(k, depth + 1);
    };
    (kids.get("") || []).forEach((g) => walk(g, 0));
    return `
      <div class="eyebrow"><b>Admin</b><span>groups</span><span>a grant to a group reaches its members and the members of every group below it</span></div>
      <h1 class="title">Groups</h1>
      <section class="section">${sectionHead("New group", "")}
        <div class="form-grid">
          <label class="field"><span class="label">Name</span><input id="g-name" placeholder="hall-copilot-study" autocomplete="off"></label>
          <label class="field"><span class="label">Inside</span><select id="g-parent">${options([["", "top level"], ...groups.map((g) => [g.name, g.name])], "")}</select></label>
          <label class="field"><span class="label">Description</span><input id="g-desc" autocomplete="off"></label>
          <button class="btn primary" data-action="group-add">Create</button>
        </div></section>
      <section class="section">${sectionHead("The organization", plural(groups.length, "group"))}
        <div class="gtree">${rows.join("") || `<p class="empty">No groups yet.</p>`}</div></section>`;
  }

  // Admin: KBs -------------------------------------------------------------------
  async function viewAdminKbs() {
    const { kbs } = await j("/api/admin/kbs");
    return `
      <div class="eyebrow"><b>Admin</b><span>hosted knowledge bases</span><span>${plural(kbs.length, "knowledge base")}</span></div>
      <h1 class="title">Knowledge bases</h1>
      <section class="section">${sectionHead("New knowledge base", "imports run from the CLI: acadus-kb server kb create --from-folder")}
        <div class="form-grid">
          <label class="field"><span class="label">Slug</span><input id="k-slug" placeholder="hall" autocomplete="off"></label>
          <label class="field"><span class="label">Name</span><input id="k-name" placeholder="HALL" autocomplete="off"></label>
          <label class="field"><span class="label">Kind</span><select id="k-kind">${options([["shared", "shared"], ["personal", "personal"]], "shared")}</select></label>
          <label class="field"><span class="label">Owner</span><input id="k-owner" placeholder="name@example.org" autocomplete="off"></label>
          <button class="btn primary" data-action="kb-add">Create</button>
        </div></section>
      <section class="section">${sectionHead("Hosted", plural(kbs.length, "knowledge base"))}
        <table class="table"><thead><tr><th>Knowledge base</th><th>Kind</th><th>Export remote</th><th>Created</th><th></th></tr></thead><tbody>
        ${kbs.map((k) => `<tr><td class="t"><a href="/kb/${enc(k.slug)}/">${esc(k.name)}</a><div class="loc">${esc(k.slug)}</div></td>
          <td><span class="tag ${k.kind === "shared" ? "fill" : "ghost"}">${esc(k.kind)}</span></td>
          <td><span class="field inline"><input value="${esc(k.export_remote || "")}" placeholder="https://github.com/..." data-remote="${esc(k.slug)}" autocomplete="off"><button class="btn small" data-action="kb-remote" data-slug="${esc(k.slug)}">Save</button></span></td>
          <td class="mono">${fmtDate(k.created_at)}${k.created_by ? `<div class="loc">${esc(k.created_by)}</div>` : ""}</td>
          <td><button class="btn small" data-action="kb-delete" data-slug="${esc(k.slug)}">Delete</button></td></tr>`).join("")}
        </tbody></table></section>`;
  }

  // Admin: grants ------------------------------------------------------------------
  async function viewGrants(params) {
    const kb = params.get("kb") || "";
    const [{ grants }, { kbs }, { groups }] = await Promise.all([j(`/api/admin/grants${kb ? `?kb=${enc(kb)}` : ""}`), j("/api/admin/kbs"), j("/api/admin/groups")]);
    return `
      <div class="eyebrow"><b>Admin</b><span>grants</span><span>the highest role any grant gives is the one that counts</span></div>
      <h1 class="title">Grants</h1>
      <div class="filters"><a class="opt" href="/#/admin/grants" aria-pressed="${!kb}">All</a>
        ${kbs.map((k) => `<a class="opt" href="/#/admin/grants?kb=${enc(k.slug)}" aria-pressed="${kb === k.slug}">${esc(k.slug)}</a>`).join("")}</div>
      <section class="section">${sectionHead("Grant a role", "")}
        <div class="form-grid">
          <label class="field"><span class="label">Knowledge base</span><select id="gr-kb">${options(kbs.map((k) => [k.slug, k.slug]), kb || kbs[0]?.slug)}</select></label>
          <label class="field"><span class="label">To</span><select id="gr-type">${options([["group", "a group"], ["user", "a person"], ["org", "everyone (org)"]], "group")}</select></label>
          <label class="field"><span class="label">Group or email</span><input id="gr-who" list="gr-groups" placeholder="hall" autocomplete="off">
            <datalist id="gr-groups">${groups.map((g) => `<option value="${esc(g.name)}">`).join("")}</datalist></label>
          <label class="field"><span class="label">Role</span><select id="gr-role">${options(ROLES.map((r) => [r, r]), "reader")}</select></label>
          <button class="btn primary" data-action="grant-add">Grant</button>
        </div></section>
      <section class="section">${sectionHead(kb ? `On ${kb}` : "Every grant", plural(grants.length, "grant"))}
        <table class="table"><thead><tr><th>Knowledge base</th><th>To</th><th>Who</th><th>Role</th><th>Since</th><th></th></tr></thead><tbody>
        ${grants.map((g) => `<tr><td class="t">${esc(g.kb)}</td><td><span class="tag ghost">${esc(g.principal_type)}</span></td>
          <td class="t">${esc(g.principal === "org" ? "everyone who can sign in" : g.principal)}</td><td>${roleTag(g.role)}</td>
          <td class="mono">${fmtDate(g.created_at)}</td>
          <td><button class="btn small" data-action="grant-remove" data-id="${g.id}">Remove</button></td></tr>`).join("")
          || `<tr><td colspan="6"><p class="empty">No grants.</p></td></tr>`}
        </tbody></table></section>`;
  }

  // Admin: audit -------------------------------------------------------------------
  async function viewAudit(params) {
    const f = { actor: params.get("actor") || "", action: params.get("action") || "", target: params.get("target") || "", before: params.get("before") || "" };
    const qs = new URLSearchParams(Object.entries({ ...f, limit: "100" }).filter(([, v]) => v));
    const { audit } = await j(`/api/admin/audit?${qs}`);
    const older = audit.length === 100 ? new URLSearchParams(Object.entries({ ...f, before: String(audit[audit.length - 1].id) }).filter(([, v]) => v)) : null;
    const detail = (d) => Object.entries(d || {}).filter(([, v]) => v !== null && v !== undefined && v !== "")
      .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(", ");
    return `
      <div class="eyebrow"><b>Admin</b><span>audit log</span><span>every change, newest first; personal state is never recorded</span></div>
      <h1 class="title">Audit log</h1>
      <div class="form-grid">
        <label class="field"><span class="label">Actor</span><input id="a-actor" value="${esc(f.actor)}" placeholder="alice@example.org"></label>
        <label class="field"><span class="label">Action</span><input id="a-action" value="${esc(f.action)}" placeholder="grant.set"></label>
        <label class="field"><span class="label">Target</span><input id="a-target" value="${esc(f.target)}" placeholder="hall"></label>
        <button class="btn primary" data-action="audit-filter">Filter</button>
      </div>
      <section class="section">${sectionHead("Entries", `${plural(audit.length, "entry", "entries")}${f.before ? ", older page" : ""}`)}
        <table class="table"><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead><tbody>
        ${audit.map((a) => `<tr><td class="mono">${fmtTime(a.at)}</td><td>${esc(a.actor)}</td><td><span class="tag ghost">${esc(a.action)}</span></td>
          <td class="t">${esc(a.target)}</td><td class="ev mono">${esc(detail(a.detail))}</td></tr>`).join("") || `<tr><td colspan="5"><p class="empty">Nothing matches.</p></td></tr>`}
        </tbody></table>
        ${older ? `<div class="row-meta" style="margin-top:16px"><a class="btn small" href="/#/admin/audit?${older}">Older</a></div>` : ""}</section>`;
  }

  // Actions -------------------------------------------------------------------
  const val = (id) => ($(`#${id}`)?.value || "").trim();
  async function act(fn, ok) {
    try { await fn(); if (ok) toast(ok); route(); } catch (e) { toast(e.message); }
  }
  const actions = {
    theme: () => {
      const order = ["auto", "light", "dark"];
      localStorage.setItem("acadus-theme", order[(order.indexOf(localStorage.getItem("acadus-theme") || "auto") + 1) % 3]);
      applyTheme();
      route();
    },
    copy: (el) => { navigator.clipboard?.writeText(el.dataset.text); toast("Copied"); },
    async "token-create"() {
      try {
        const body = { name: val("t-name"), kb: val("t-kb") || null, read_only: $("#t-ro").checked, expires_days: +val("t-days") || null };
        const t = await send("POST", "/api/tokens", body);
        await route();
        $("#t-new").innerHTML = `<div class="banner token-once"><p><b>Copy it now; it is not shown again.</b> <code>${esc(t.token)}</code></p>
          <button class="btn small signal" data-action="copy" data-text="${esc(t.token)}">Copy</button></div>`;
      } catch (e) { toast(e.message); }
    },
    "token-revoke": (el) => confirm("Revoke this token? Anything using it stops working.") && act(() => send("DELETE", `/api/tokens/${el.dataset.id}`), "Revoked"),
    "user-add": () => act(() => send("POST", "/api/admin/users", { email: val("u-email"), name: val("u-name"), admin: $("#u-admin").checked }), "Added"),
    "user-admin": (el) => act(() => send("PATCH", `/api/admin/users/${enc(el.dataset.email)}`, { admin: el.dataset.value === "on" }), "Updated"),
    "user-delete": (el) => confirm(`Delete ${el.dataset.email} with their tokens, grants, and personal state?`)
      && act(() => send("DELETE", `/api/admin/users/${enc(el.dataset.email)}`), "Deleted"),
    "group-add": () => act(() => send("POST", "/api/admin/groups", { name: val("g-name"), parent: val("g-parent") || null, description: val("g-desc") }), "Created"),
    "group-parent": (el) => act(() => send("PATCH", `/api/admin/groups/${enc(el.dataset.group)}`,
      { parent: $(`[data-parent="${CSS.escape(el.dataset.group)}"]`).value || null }), "Moved"),
    "group-delete": (el) => confirm(`Delete the group ${el.dataset.group} and its grants?`) && act(() => send("DELETE", `/api/admin/groups/${enc(el.dataset.group)}`), "Deleted"),
    "member-add": (el) => act(() => send("POST", `/api/admin/groups/${enc(el.dataset.group)}/members`,
      { email: $(`[data-member="${CSS.escape(el.dataset.group)}"]`).value.trim() }), "Added"),
    "member-remove": (el) => act(() => send("DELETE", `/api/admin/groups/${enc(el.dataset.group)}/members/${enc(el.dataset.email)}`), "Removed"),
    "kb-add": () => act(() => send("POST", "/api/admin/kbs", { slug: val("k-slug"), name: val("k-name"), kind: val("k-kind"), owner: val("k-owner") || null }), "Created"),
    "kb-remote": (el) => act(() => send("PATCH", `/api/admin/kbs/${enc(el.dataset.slug)}`,
      { export_remote: $(`[data-remote="${CSS.escape(el.dataset.slug)}"]`).value.trim() || null }), "Saved"),
    "kb-delete": (el) => confirm(`Delete ${el.dataset.slug}? Its folder moves to deleted/ on the server.`) && act(() => send("DELETE", `/api/admin/kbs/${enc(el.dataset.slug)}`), "Deleted"),
    "grant-add": () => {
      const type = val("gr-type");
      return act(() => send("POST", "/api/admin/grants", { kb: val("gr-kb"), principal_type: type, principal: type === "org" ? null : val("gr-who"), role: val("gr-role") }), "Granted");
    },
    "grant-remove": (el) => act(() => send("DELETE", `/api/admin/grants/${el.dataset.id}`), "Removed"),
    "audit-filter": () => {
      const p = new URLSearchParams(Object.entries({ actor: val("a-actor"), action: val("a-action"), target: val("a-target") }).filter(([, v]) => v));
      location.hash = `#/admin/audit${p.toString() ? `?${p}` : ""}`;
    },
  };
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (el && actions[el.dataset.action]) { e.preventDefault(); actions[el.dataset.action](el, e); }
  });

  // Router ------------------------------------------------------------------
  const routes = [[/^$/, viewKbs], [/^tokens$/, viewTokens], [/^ledger$/, viewLedger], [/^admin\/users$/, viewUsers], [/^admin\/groups$/, viewGroups],
    [/^admin\/kbs$/, viewAdminKbs], [/^admin\/grants$/, viewGrants], [/^admin\/audit$/, viewAudit]];
  async function route() {
    const [path, qs] = location.hash.replace(/^#\/?/, "").split("?");
    renderRail(path);
    const hit = routes.find(([re]) => re.test(path));
    let html;
    try {
      if (path.startsWith("admin") && !me.admin) throw new Error("The admin pages are for server admins");
      html = hit ? await hit[1](new URLSearchParams(qs || "")) : `<h1 class="title">Nothing at ${esc(path)}</h1><a class="btn" href="/">Back</a>`;
    } catch (err) {
      html = `<div class="eyebrow"><b>Error</b></div><h1 class="title">${esc(err.message)}</h1><a class="btn" href="/">Back</a>`;
    }
    main.innerHTML = `<div class="page">${html}</div>`;
    phone?.layout(main);
    phone?.restore();
  }
  function applyTheme() {
    const t = localStorage.getItem("acadus-theme") || "auto";
    if (t === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.dataset.theme = t;
  }

  applyTheme();
  window.addEventListener("hashchange", route);
  phone?.onChange(() => me && route());
  j("/api/me").then((m) => { me = m; route(); }).catch((e) => toast(e.message));
})();
