// The data layer: one method per endpoint of the JSON API in web.py. Long runs (add, ask) return a cancel function and deliver their
// events through an EventSource that replays from the start.
window.api = (() => {
  const enc = encodeURIComponent;
  const qs = (o) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined && v !== "") p.set(k, v);
    const s = p.toString();
    return s ? `?${s}` : "";
  };
  async function j(path, opts = {}) {
    const r = await fetch(path, { credentials: "same-origin", ...opts,
      headers: opts.body instanceof FormData ? {} : { "content-type": "application/json" } });
    const d = await r.json().catch(() => ({ error: r.statusText }));
    if (!r.ok) throw new Error(d.error || r.statusText);
    return d;
  }
  const post = (path, body) => j(path, { method: "POST", body: JSON.stringify(body || {}) });
  function stream(id, onEvent) {
    const es = new EventSource(`/api/stream/${enc(id)}`);
    es.onmessage = (e) => onEvent(JSON.parse(e.data));
    es.addEventListener("end", () => es.close());
    es.onerror = () => { if (es.readyState === EventSource.CLOSED) return; };
    return () => es.close();
  }
  function run(start, onEvent) {
    let close = null, cancelled = false;
    start.then((r) => { if (!cancelled) close = stream(r.id, onEvent); })
      .catch((e) => onEvent({ type: "error", text: e.message }));
    return () => { cancelled = true; close?.(); };
  }

  return {
    mode: "http",
    overview: () => j("/api/overview"),
    nodes: () => j("/api/nodes"),
    papers: ({ status = null, sort = "added", text = null } = {}) => j(`/api/papers${qs({ status, sort, text })}`),
    source: (id) => j(`/api/source/${enc(id)}`),
    search: (q, { kind = null, limit = 20 } = {}) => j(`/api/search${qs({ q, kind, limit })}`),
    get: (id) => j(`/api/get/${enc(id)}`),
    neighbors: (id, { relation = null, direction = "both", depth = 1 } = {}) =>
      j(`/api/neighbors/${enc(id)}${qs({ relation, direction, depth })}`),
    concepts: () => j("/api/concepts"),
    challenges: ({ status = null, about = null } = {}) => j(`/api/challenges${qs({ status, about })}`),
    contradictions: ({ about = null } = {}) => j(`/api/contradictions${qs({ about })}`),
    timeline: (slug) => j(`/api/timeline/${enc(slug)}`),
    queue: (n = 20) => j(`/api/queue${qs({ n })}`),
    proposals: () => j("/api/proposals"),
    decide: (id, outcome, note = null) => post(`/api/proposals/${enc(id)}/${outcome === "approved" ? "approve" : "reject"}`, { note }),
    mark: (paper_id, status) => post("/api/mark", { paper_id, status }),
    async stage(file) {
      const fd = new FormData();
      fd.append("file", file);
      return j("/api/inbox", { method: "POST", body: fd });
    },
    unstage: (item) => (item.path ? post("/api/unstage", { path: item.path }) : Promise.resolve()),
    plan: (items) => post("/api/plan", { items }),
    add: (items, onEvent, decisions = {}) => run(post("/api/jobs", { items, decisions }), onEvent),
    heal: (body, onEvent) => run(post("/api/heal", body), onEvent),
    async healUpload(file) {
      const fd = new FormData();
      fd.append("file", file);
      return j("/api/heal-upload", { method: "POST", body: fd });
    },
    promote: (body, onEvent) => run(post("/api/promote", body), onEvent),
    retryFailed: (onEvent) => run(post("/api/retry-failed", {}), onEvent),
    asks: () => j("/api/asks"),
    ask: (question, { about = null } = {}, onEvent) => run(post("/api/ask", { question, about }), onEvent),
  };
})();
