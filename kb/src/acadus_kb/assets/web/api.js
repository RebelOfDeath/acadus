// The data layer: one method per endpoint of the JSON API in web.py. Long runs (add, ask) return a cancel function and deliver their
// events through an EventSource that replays from the start. Paths are relative to the page, so the same calls work at / for
// `serve web` and at /kb/<slug>/ on the org server, where `csrf` (from /api/me) goes with every request that changes something.
// Extension scripts load before app.js and call AcadusExt.register; app.js replaces this stub with the real one and drains it.
window.AcadusExt = window.AcadusExt || { pending: [], register(def) { this.pending.push(def); } };

window.api = (() => {
  const enc = encodeURIComponent;
  const qs = (o) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined && v !== "") p.set(k, v);
    const s = p.toString();
    return s ? `?${s}` : "";
  };
  let csrf = null;
  async function j(path, opts = {}) {
    const headers = opts.body instanceof FormData ? {} : { "content-type": "application/json" };
    if (csrf && opts.method && opts.method !== "GET") headers["x-csrf-token"] = csrf;
    const r = await fetch(path, { credentials: "same-origin", ...opts, headers });
    const d = await r.json().catch(() => ({ error: r.statusText }));
    if (!r.ok) throw Object.assign(new Error(d.error || r.statusText), { status: r.status });   // `status` lets a page tell 401, 403, and 404 apart
    return d;
  }
  const post = (path, body) => j(path, { method: "POST", body: JSON.stringify(body || {}) });
  const put = (path, body) => j(path, { method: "PUT", body: JSON.stringify(body || {}) });
  // `onLost`, when given, is called if the stream closes without its end event (the server forgot it, or went away).
  function stream(id, onEvent, onLost) {
    const es = new EventSource(`api/stream/${enc(id)}`);
    let ended = false;
    es.onmessage = (e) => onEvent(JSON.parse(e.data));
    es.addEventListener("end", () => { ended = true; es.close(); });
    es.onerror = () => { if (es.readyState === EventSource.CLOSED && !ended && onLost) { ended = true; onLost(); } };
    return () => es.close();
  }
  function run(start, onEvent, onLost) {
    let close = null, cancelled = false;
    start.then((r) => { if (!cancelled) close = stream(r.id, onEvent, onLost); })
      .catch((e) => onEvent({ type: "error", text: e.message }));
    return () => { cancelled = true; close?.(); };
  }

  return {
    mode: "http",
    overview: () => j("api/overview"),
    // `layer` is local, an upstream's name, or all; without it a knowledge base with upstreams answers lists
    // (papers, search, queue) from every layer and shows one graph (neighbors, concepts, challenges) at a time.
    nodes: ({ layer = null } = {}) => j(`api/nodes${qs({ layer })}`),
    papers: ({ status = null, sort = "added", text = null, layer = null } = {}) => j(`api/papers${qs({ status, sort, text, layer })}`),
    source: (id, { layer = null } = {}) => j(`api/source/${enc(id)}${qs({ layer })}`),
    search: (q, { kind = null, limit = 20, layer = null } = {}) => j(`api/search${qs({ q, kind, limit, layer })}`),
    get: (id, { layer = null } = {}) => j(`api/get/${enc(id)}${qs({ layer })}`),
    neighbors: (id, { relation = null, direction = "both", depth = 1, layer = null } = {}) =>
      j(`api/neighbors/${enc(id)}${qs({ relation, direction, depth, layer })}`),
    concepts: ({ layer = null } = {}) => j(`api/concepts${qs({ layer })}`),
    challenges: ({ status = null, about = null, layer = null } = {}) => j(`api/challenges${qs({ status, about, layer })}`),
    contradictions: ({ about = null, layer = null } = {}) => j(`api/contradictions${qs({ about, layer })}`),
    timeline: (slug, { layer = null } = {}) => j(`api/timeline/${enc(slug)}${qs({ layer })}`),
    queue: (n = 20, { layer = null } = {}) => j(`api/queue${qs({ n, layer })}`),
    upstreams: () => j("api/upstreams"),
    pull: (name, onEvent) => run(post("api/pull", { name }), onEvent),
    copyPlan: (ref) => post("api/copy", { ref, plan: true }),
    copy: (ref, onEvent) => run(post("api/copy", { ref }), onEvent),
    proposals: () => j("api/proposals"),
    // The cached cards that may stand in for this paper's own card, and the choice on one of them (reuse, fresh, or different).
    nearHits: (id) => j(`api/near-hits/${enc(id)}`),
    decideNear: (id, key, choice, note = null) => post(`api/near-hits/${enc(id)}`, { key, choice, note }),
    decide: (id, outcome, note = null, choice = null) => post(`api/proposals/${enc(id)}/${outcome === "approved" ? "approve" : "reject"}`, { note, choice }),
    mark: (paper_id, status, layer = null) => post("api/mark", { paper_id, status, layer }),
    async stage(file) {
      const fd = new FormData();
      fd.append("file", file);
      return j("api/inbox", { method: "POST", body: fd });
    },
    unstage: (item) => (item.path ? post("api/unstage", { path: item.path }) : Promise.resolve()),
    plan: (items) => post("api/plan", { items }),
    add: (items, onEvent, decisions = {}) => run(post("api/jobs", { items, decisions }), onEvent),
    heal: (body, onEvent) => run(post("api/heal", body), onEvent),
    async healUpload(file) {
      const fd = new FormData();
      fd.append("file", file);
      return j("api/heal-upload", { method: "POST", body: fd });
    },
    promote: (body, onEvent) => run(post("api/promote", body), onEvent),
    retryFailed: (onEvent) => run(post("api/retry-failed", {}), onEvent),
    asks: () => j("api/asks"),
    ask: (question, { about = null, layer = null } = {}, onEvent) => run(post("api/ask", { question, about, layer }), onEvent),
    // An extension's own routes, /api/x/<name>/...: api.x("name").get("/memos", { status }), .post("/memos", body).
    // A run an extension's route started (it answered {id}) streams the way Ask does: api.run(api.x("name").post(...), onEvent) returns
    // a cancel function; api.stream(id, onEvent) reads a stream whose id is already known.
    run,
    stream,
    x: (name) => ({
      get: (path, params = {}) => j(`api/x/${name}${path}${qs(params)}`),
      post: (path, body) => post(`api/x/${name}${path}`, body),
      put: (path, body) => put(`api/x/${name}${path}`, body),
    }),
    // The org server only: who is signed in, their role here, and notes.
    me: () => j("/api/me"),
    info: () => j("api/info"),
    setCsrf: (token) => { csrf = token; },
    notes: (id, text) => put(`api/notes/${enc(id)}`, { text }),
    teamNotes: (id, text) => put(`api/team-notes/${enc(id)}`, { text }),
    // What the signed-in person contributed to this knowledge base, and its status.
    contributions: () => j("api/contributions"),
  };
})();
