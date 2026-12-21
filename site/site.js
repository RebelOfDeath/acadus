// Scroll behaviour for the landing page. Without JavaScript every section is plain, readable text
// and every diagram is fully drawn.
(() => {
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const svg = "http://www.w3.org/2000/svg";
  const el = (tag, attrs, parent) => {
    const n = document.createElementNS(svg, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.append(n);
    return n;
  };
  root.classList.add("js");
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("ready")));

  // Generated parts of the diagrams.
  // The sweep inside the ring: 3 settings by 5 seeds, one run that failed.
  const sweep = document.querySelector('.ill[data-i="3"]');
  for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) {
    const cell = el("rect", { class: "cell" + (r === 1 && c === 3 ? " fail" : ""), x: 138 + c * 26, y: 150 + r * 26, width: 18, height: 18 }, sweep);
    cell.style.setProperty("--c", r * 5 + c);
  }
  // Every drawn line gets its own length, so it can be drawn in from nothing.
  document.querySelectorAll(".ill .draw").forEach((p, i) => {
    try { p.style.setProperty("--len", Math.ceil(p.getTotalLength()) + 1); } catch (_) {}
    if (!p.style.getPropertyValue("--k")) p.style.setProperty("--k", i % 9);
  });


  // The ring: one node per stage, the stage name, and the stage's illustration.
  const names = ["Literature", "Ideation", "Implementation", "Experiments", "Analysis", "Writing", "New questions"];
  const short = ["Lit", "Idea", "Code", "Runs", "Result", "Paper", "Next"];
  const nodes = document.querySelector(".ring .nodes");
  names.forEach((_, i) => {
    const a = -Math.PI / 2 + (i / names.length) * Math.PI * 2;
    const g = el("g", { class: "node" }, nodes);
    el("circle", { cx: 200 + 150 * Math.cos(a), cy: 200 + 150 * Math.sin(a), r: 9 }, g);
    const t = el("text", {
      x: 200 + 182 * Math.cos(a), y: 204 + 182 * Math.sin(a),
      "text-anchor": Math.abs(Math.cos(a)) < .2 ? "middle" : Math.cos(a) > 0 ? "start" : "end",
    }, g);
    t.textContent = short[i];
  });
  const nodeEls = [...nodes.children];
  const ills = [...document.querySelectorAll(".ill")];
  const stageN = document.querySelector(".stage-n");
  const stageW = document.querySelector(".stage-w");
  const steps = [...document.querySelectorAll(".step")];
  const loop = document.querySelector(".loop");
  let current = -1;

  function setStage(i) {
    if (i === current) return;
    current = i;
    nodeEls.forEach((n, k) => { n.classList.toggle("on", k === i); n.classList.toggle("done", k < i); });
    ills.forEach((g, k) => g.classList.toggle("on", k === i));
    const label = String(i + 1);
    if (reduced) { stageN.textContent = label; stageW.textContent = names[i]; return; }
    stageW.classList.add("swap");
    setTimeout(() => { stageN.textContent = label; stageW.textContent = names[i]; stageW.classList.remove("swap"); }, 180);
  }

  // The research loop diagram draws itself as it scrolls through the screen: the stages from left to
  // right with the arrows between them, then the three lines back to Ideation with their labels, then
  // "new questions" back to Literature. Scrolling back undraws it. With reduced motion it stays drawn.
  const map = document.querySelector(".loopmap");
  const mapParts = [];
  if (map && !reduced) {
    const words = [...map.querySelectorAll(".row text")];
    const forward = [...map.querySelectorAll(".flow .draw:not(.back):not(.new)")];
    const backs = [...map.querySelectorAll(".flow .back")];
    const fresh = map.querySelector(".flow .new");
    const notes = [...map.querySelectorAll(".note:not(.signal)")];
    const signal = map.querySelector(".note.signal");
    const add = (node, a, b) => {
      const part = { node, a, b, path: node.tagName === "path" };
      if (part.path) {
        part.len = Math.ceil(node.getTotalLength()) + 1;
        part.marker = node.getAttribute("marker-end");
        node.style.strokeDasharray = part.len;
      }
      mapParts.push(part);
    };
    words.forEach((w, i) => {
      add(w, i * 0.07, i * 0.07 + 0.06);
      if (forward[i]) add(forward[i], i * 0.07 + 0.035, i * 0.07 + 0.075);
    });
    backs.forEach((p, i) => {
      const a = 0.44 + i * 0.1;
      add(p, a, a + 0.14);
      if (notes[i]) add(notes[i], a + 0.1, a + 0.16);
    });
    if (fresh) add(fresh, 0.78, 0.95);
    if (signal) add(signal, 0.92, 1);
  }
  function drawMap() {
    if (!mapParts.length) return;
    const vh = innerHeight;
    const r = map.getBoundingClientRect();
    // 0 when the diagram's top reaches 90% of the screen height, 1 when it reaches 30%.
    const p = Math.min(1, Math.max(0, (vh * 0.9 - r.top) / (vh * 0.6)));
    for (const part of mapParts) {
      const t = Math.min(1, Math.max(0, (p - part.a) / (part.b - part.a)));
      if (part.path) {
        part.node.style.strokeDashoffset = (part.len * (1 - t)).toFixed(1);
        // The arrowhead appears when its line arrives.
        if (t >= 0.999) part.node.setAttribute("marker-end", part.marker);
        else part.node.removeAttribute("marker-end");
      } else {
        part.node.style.opacity = t.toFixed(3);
        part.node.style.transform = `translateY(${((1 - t) * 10).toFixed(1)}px)`;
      }
    }
  }

  // Scroll-linked values: the hero's drift, the ring, and the active step.
  let ticking = false;
  function frame() {
    ticking = false;
    const vh = innerHeight;
    root.style.setProperty("--squeeze", Math.min(1, scrollY / vh).toFixed(3));
    const r = loop.getBoundingClientRect();
    const span = r.height - vh;
    loop.style.setProperty("--loop", Math.min(1, Math.max(0, -r.top / (span > 0 ? span : 1))).toFixed(4));
    let best = 0, bestDist = Infinity;
    steps.forEach((s, k) => {
      const b = s.getBoundingClientRect();
      const d = Math.abs(b.top + b.height / 2 - vh / 2);
      if (d < bestDist) { bestDist = d; best = k; }
    });
    setStage(best);
    drawMap();
  }
  addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } }, { passive: true });
  addEventListener("resize", frame);
  // ?at=<fraction> jumps to that point of the page, for screenshots and review.
  const at = parseFloat(new URLSearchParams(location.search).get("at"));
  if (at >= 0 && at <= 1) { root.style.scrollBehavior = "auto"; scrollTo(0, at * (root.scrollHeight - innerHeight)); }
  frame();
})();

// The globe beside the hero: a turning sphere of points with the stages of the research loop and the
// tools Acadus works with. Every few seconds a red line traces a number in the paper back through the
// run, the code and the idea to the literature, which is what Acadus keeps linked. Drag to turn it;
// click a name to open its page in the guide. With reduced motion it stands still.
(() => {
  const canvas = document.querySelector(".globe");
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext("2d");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const TAU = Math.PI * 2;

  const STAGES = [
    ["Literature", "docs/literature.html"], ["Ideas", "docs/ideas.html"], ["Code", "docs/languages.html"],
    ["Runs", "docs/experiments.html"], ["Analysis", "docs/experiments.html"], ["Paper", "docs/manuscript.html"],
  ];
  const TOOLS = [
    ["Claude Code", "docs/ai-agents.html"], ["VS Code", "docs/install.html"], ["JetBrains IDEs", "docs/install.html"],
    ["Overleaf", "docs/overleaf.html"], ["Zotero", "docs/literature.html"], ["arXiv", "docs/literature.html"],
    ["Slurm", "docs/experiments.html"], ["Docker", "docs/experiments.html"], ["Python", "docs/languages.html"],
    ["R", "docs/languages.html"], ["Julia", "docs/languages.html"], ["LaTeX", "docs/manuscript.html"],
  ];
  // The trace: from the paper back to where its numbers came from.
  const TRACE = ["Paper", "Analysis", "Runs", "Code", "Ideas", "Literature"];

  // Points spread evenly over the sphere (a Fibonacci lattice).
  const N = 460;
  const dots = [];
  for (let i = 0; i < N; i++) {
    const y = 1 - (i + 0.5) * 2 / N, r = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
    dots.push([r * Math.cos(a), y, r * Math.sin(a)]);
  }
  // Named points: stages on a band around the equator, tools above and below it.
  const fromAngles = (lat, lon) => [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
  const nodes = [];
  STAGES.forEach(([name, href], i) => nodes.push({ name, href, stage: true, v: fromAngles(0.12 * Math.sin(i * 2.1), i / STAGES.length * TAU) }));
  TOOLS.forEach(([name, href], i) => {
    const up = i % 2 === 0 ? 1 : -1;
    nodes.push({ name, href, stage: false, v: fromAngles(up * (0.62 + 0.22 * ((i >> 1) % 3) / 2), (i + 0.5) / TOOLS.length * TAU + 0.3) });
  });
  const byName = Object.fromEntries(nodes.map((n) => [n.name, n]));

  // Points along the great circle from a to b.
  const arc = (a, b, steps = 28) => {
    const dot = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
    const w = Math.acos(dot), s = Math.sin(w) || 1, out = [];
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, p = Math.sin((1 - t) * w) / s, q = Math.sin(t * w) / s;
      out.push([a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q]);
    }
    return out;
  };
  const ring = STAGES.map((s, i) => arc(byName[s[0]].v, byName[STAGES[(i + 1) % STAGES.length][0]].v));
  const trace = TRACE.slice(1).map((name, i) => arc(byName[TRACE[i]].v, byName[name].v, 36));

  let colors = {};
  const readColors = () => {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    colors = { ink: v("--ink"), ink2: v("--ink-2"), ink3: v("--ink-3"), hair: v("--hair"), signal: v("--signal"), paper: v("--paper"),
      font: v("--f-display") };
  };
  readColors();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", readColors);

  let W = 0, H = 0, R = 0, cx = 0, cy = 0, dpr = 1;
  const resize = () => {
    const b = canvas.getBoundingClientRect();
    dpr = Math.min(2, devicePixelRatio || 1);
    W = b.width; H = b.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    R = Math.min(W * 0.32, (H - 30) * 0.42); cx = W / 2; cy = (H - 24) / 2;
  };

  let yaw = 0.4, pitch = -0.32, spin = 0.00011;
  const project = (v) => {
    const cy_ = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const x = v[0] * cy_ + v[2] * sy, z0 = -v[0] * sy + v[2] * cy_;
    const y = v[1] * cp - z0 * sp, z = v[1] * sp + z0 * cp;
    return [cx + x * R, cy - y * R, z];
  };
  const alpha = (z, lo = 0.08) => lo + (1 - lo) * Math.max(0, (z + 1) / 2) ** 1.6;

  const strokePath = (pts, color, width, fade, upto = 1) => {
    const n = Math.max(1, Math.floor((pts.length - 1) * upto));
    ctx.lineWidth = width; ctx.strokeStyle = color; ctx.lineCap = "round";
    for (let k = 0; k < n; k++) {
      const a = project(pts[k]), b = project(pts[k + 1]);
      if (a[2] < -0.05 && b[2] < -0.05) continue;
      ctx.globalAlpha = fade * alpha((a[2] + b[2]) / 2, 0.02);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };

  // Trace timing: 3.2 s drawing, 1.4 s holding, 0.8 s fading, 2 s waiting.
  const CYCLE = 7400, DRAW = 3200, HOLD = 1400, FADE = 800;
  let hover = null, placed = [];

  function draw(time) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // The sphere's dots, back ones faint.
    for (const d of dots) {
      const [x, y, z] = project(d);
      ctx.globalAlpha = alpha(z, 0.05) * 0.85;
      ctx.fillStyle = colors.ink3;
      ctx.beginPath(); ctx.arc(x, y, 0.7 + 0.9 * (z + 1) / 2, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // The loop of stages.
    for (const pts of ring) strokePath(pts, colors.ink2, 1, 0.55);
    // The trace back from the paper.
    const t = reduced ? DRAW + 1 : time % CYCLE;
    const fade = t < DRAW + HOLD ? 1 : t < DRAW + HOLD + FADE ? 1 - (t - DRAW - HOLD) / FADE : 0;
    const reach = Math.min(1, t / DRAW) * trace.length;
    if (fade > 0) trace.forEach((pts, i) => { if (reach > i) strokePath(pts, colors.signal, 2.4, fade, Math.min(1, reach - i)); });
    // Names, front ones on top.
    placed = nodes.map((n) => ({ n, p: project(n.v) })).sort((a, b) => a.p[2] - b.p[2]);
    const lit = new Set(fade > 0 ? TRACE.slice(0, Math.floor(reach) + 1) : []);
    for (const { n, p } of placed) {
      const [x, y, z] = p;
      const a = alpha(z, 0);
      if (a < 0.04) continue;
      const on = lit.has(n.name), isHover = hover === n;
      ctx.globalAlpha = a;
      ctx.fillStyle = on ? colors.signal : n.stage ? colors.ink : colors.ink2;
      ctx.beginPath(); ctx.arc(x, y, n.stage ? 4.2 : 3, 0, TAU); ctx.fill();
      const size = n.stage ? 15 : 12.5;
      ctx.font = `${n.stage ? 700 : 500} ${size}px ${colors.font}`;
      ctx.textBaseline = "middle";
      const right = x >= cx - 4;
      ctx.textAlign = right ? "left" : "right";
      const tx = x + (right ? 9 : -9);
      // A halo in the paper colour keeps names readable over the dots.
      ctx.lineWidth = 4; ctx.strokeStyle = colors.paper; ctx.lineJoin = "round";
      ctx.strokeText(n.name, tx, y);
      ctx.fillStyle = isHover ? colors.signal : on ? colors.signal : n.stage ? colors.ink : colors.ink2;
      ctx.fillText(n.name, tx, y);
      if (isHover) {
        const w = ctx.measureText(n.name).width;
        ctx.fillRect(right ? tx : tx - w, y + size * 0.62, w, 1.5);
      }
      n.box = { x: right ? tx - 12 : tx - ctx.measureText(n.name).width - 4, y: y - size * 0.7, w: ctx.measureText(n.name).width + 16, h: size * 1.4, z };
    }
    ctx.globalAlpha = 1;
  }

  // Animation runs only while the globe is on screen and the tab is visible.
  let visible = true, last = 0, raf = 0, dragging = false;
  const tick = (time) => {
    raf = 0;
    if (!dragging && !reduced) yaw += spin * Math.min(64, time - (last || time));
    last = time;
    draw(time);
    if (visible && !reduced && !document.hidden) raf = requestAnimationFrame(tick);
  };
  const start = () => { if (!raf) { last = 0; raf = requestAnimationFrame(tick); } };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); }).observe(canvas);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) start(); });
  new ResizeObserver(() => { resize(); draw(performance.now()); }).observe(canvas);
  resize();
  draw(performance.now());
  start();

  // Pointer: drag to turn, hover a name to highlight it, click to open its page.
  const at = (e) => {
    const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    for (let i = placed.length - 1; i >= 0; i--) {
      const n = placed[i].n, box = n.box;
      if (box && box.z > -0.1 && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) return n;
    }
    return null;
  };
  let downX = 0, downY = 0, moved = false;
  canvas.addEventListener("pointerdown", (e) => {
    dragging = true; moved = false; downX = e.clientX; downY = e.clientY;
    canvas.setPointerCapture(e.pointerId); canvas.classList.add("dragging");
  });
  canvas.addEventListener("pointermove", (e) => {
    if (dragging) {
      const dx = e.clientX - downX, dy = e.clientY - downY;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      yaw += dx * 0.006; pitch = Math.max(-1.1, Math.min(1.1, pitch + dy * 0.004));
      downX = e.clientX; downY = e.clientY;
      if (reduced) draw(performance.now());
      return;
    }
    const n = at(e);
    if (n !== hover) { hover = n; canvas.classList.toggle("over", !!n); if (reduced) draw(performance.now()); }
  });
  const end = (e) => {
    if (!dragging) return;
    dragging = false; canvas.classList.remove("dragging");
    if (!moved) { const n = at(e); if (n) location.href = n.href; }
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", () => { dragging = false; canvas.classList.remove("dragging"); });
  canvas.addEventListener("pointerleave", () => { if (!dragging && hover) { hover = null; canvas.classList.remove("over"); } });
})();

// The install panel: one tab per place you work, arrow keys move between tabs, and every command
// block gets a copy button. Without JavaScript all panels show one after another.
(() => {
  const tabs = [...document.querySelectorAll('.tabs [role="tab"]')];
  if (!tabs.length) return;
  const select = (tab, focus) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
    if (focus) tab.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => select(t, false));
    t.addEventListener("keydown", (e) => {
      const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (k) { e.preventDefault(); select(tabs[(i + k + tabs.length) % tabs.length], true); }
      if (e.key === "Home") { e.preventDefault(); select(tabs[0], true); }
      if (e.key === "End") { e.preventDefault(); select(tabs[tabs.length - 1], true); }
    });
  });
  select(tabs[0], false);
  document.querySelectorAll(".panel pre").forEach((pre) => {
    const b = document.createElement("button");
    b.className = "copy"; b.type = "button"; b.textContent = "Copy";
    b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(pre.querySelector("code").textContent); b.textContent = "Copied"; }
      catch { b.textContent = "Select and copy"; }
      setTimeout(() => { b.textContent = "Copy"; }, 1600);
    });
    pre.append(b);
  });
})();

// The product window under the hero. Four scenes play in turn while it is on screen: a result goes
// stale when its script changes, it is regenerated, the sentence around the new number is reviewed,
// and the bibliography is checked. The numbers are those of the iris example at 200 and 40 epochs.
// A click on a scene plays that one. With reduced motion each scene shows its end state.
(() => {
  const demo = document.querySelector(".demo");
  if (!demo) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const q = (s) => demo.querySelector(s);
  const codeEl = q("[data-code]"), pageEl = q("[data-page]"), sideEl = q("[data-side]"), fileEl = q("[data-file]"), capEl = q("[data-cap]");
  const tabs = [...demo.querySelectorAll(".demo-tabs button")];
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");

  const OLD = { epochs: "200", acc: "84.44%", f1: "0.8565" };
  const NEW = { epochs: "40", acc: "75.56%", f1: "0.7639" };
  const SENT_OLD = "Training for 200 epochs is enough for the loss to settle.";
  const SENT_NEW = "Training for 40 epochs stops before the loss settles, which costs about nine points of accuracy.";
  const REFS = [
    ["fisher1936use", "R. A. Fisher. The use of multiple measurements in taxonomic problems. 1936."],
    ["snoek2012practical", "J. Snoek, H. Larochelle, R. P. Adams. Practical Bayesian optimization of machine learning algorithms. 2012."],
    ["kingma2015adam", "D. P. Kingma, J. Ba. Adam: A method for stochastic optimization. 2015."],
    ["li2018hyperband", "L. Li et al. Hyperband: A novel bandit-based approach to hyperparameter optimization. 2018."],
    ["loshchilov2019decoupled", "I. Loshchilov, F. Hutter. Decoupled weight decay regularization. 2019."],
    ["smith2023probing", "J. Smith. Probing small classifiers on the iris data. 2023."],
  ];

  let S;
  const fresh = () => ({ file: "train", typed: OLD.epochs, caret: false, mark: 0, vals: OLD, valState: "", curve: "long",
    sentence: SENT_OLD, sentState: "", side: "current", page: "results", cite: null });

  // Editor contents per file.
  const files = {
    train: () => [
      `<span class="kw">import</span> json`, `<span class="kw">import</span> numpy <span class="kw">as</span> np`, "",
      `SEED = <span class="num">7</span>`, `HIDDEN_LAYERS = [<span class="num">8</span>, <span class="num">16</span>, <span class="num">32</span>]`,
      `LEARNING_RATES = [<span class="num">0.001</span>, <span class="num">0.01</span>, <span class="num">0.05</span>]`,
      `MAX_EPOCHS = <span class="num">${S.typed}</span>${S.caret ? '<span class="caret"></span>' : ""}`, "",
      `<span class="kw">def</span> train(config):`, `    ...`, "",
      `metrics = evaluate(best_model)`, `<span class="kw">with</span> open(<span class="num">"results/metrics.json"</span>, <span class="num">"w"</span>) <span class="kw">as</span> f:`,
      `    json.dump(metrics, f)`,
    ],
    tex: () => {
      const b = (id) => `<span class="bind${S.valState === "stale" ? " stale" : ""}">\\acadusvalue{${id}}</span>`;
      return [
        `<span class="kw">\\section</span>{Results}`, "",
        `On the ${b("n_test")} test samples the model`, `reaches an accuracy of ${b("acc")}, trained`,
        `for ${b("max_epochs")} epochs, with a macro F1`, `of ${b("f1")}.`,
        ...wrap(S.sentence.replace(/(\d+) epochs/, (m, n) => `\\acadusvalue{max_epochs} epochs`), 44), "",
        `<span class="cmt">% acadus:figure id=fig_loss</span>`, `<span class="kw">\\includegraphics</span>{figures/loss.pdf}`,
      ];
    },
    bib: () => [
      `@article{fisher1936use,`, `  title = {The use of multiple measurements ...},`, `}`,
      `@inproceedings{kingma2015adam,`, `  title = {Adam: A method for stochastic ...},`, `}`,
      `@inproceedings{loshchilov2019decoupled, ...}`, `@inproceedings{snoek2012practical, ...}`, `@article{li2018hyperband, ...}`,
      `@article{smith2023probing,`, `  title = {Probing small classifiers on the iris data},`, `  year = {2023},`, `}`,
    ],
  };
  const FILE_NAMES = { train: "scripts/train.py", tex: "paper/main.tex", bib: "paper/references.bib" };
  function wrap(text, n) {
    const out = []; let line = "";
    for (const w of text.split(" ")) { if ((line + " " + w).trim().length > n) { out.push(line.trim()); line = w; } else line += " " + w; }
    if (line.trim()) out.push(line.trim());
    return out.map((l) => esc(l));
  }

  const v = (k) => `<span class="v ${S.valState}">${S.vals[k]}</span>`;
  const curve = () => {
    // The loss falls and levels off over 200 epochs; at 40 epochs it stops while still falling.
    const n = S.curve === "long" ? 200 : 40, pts = [];
    for (let e = 0; e <= n; e += n / 40) pts.push([8 + (e / 200) * 300, 82 - 70 * (1 - Math.exp(-e / 28))]);
    return `<svg viewBox="0 0 320 96" aria-hidden="true"><path d="M8 8 V86 H312" fill="none" stroke="#9a958a" stroke-width="1"/>`
      + `<polyline points="${pts.map((p) => p.map((x) => x.toFixed(1)).join(",")).join(" ")}" fill="none" stroke="#1b1a17" stroke-width="1.6"/>`
      + `<text x="312" y="94" font-size="8" text-anchor="end" fill="#66625a">epoch ${n}</text></svg>`;
  };

  function render() {
    fileEl.textContent = FILE_NAMES[S.file];
    codeEl.innerHTML = files[S.file]().map((l, i) => `<div class="ln${S.mark === i + 1 ? " hl" : ""}" data-n="${i + 1}"><span>${l || " "}</span></div>`).join("");
    if (S.page === "results") {
      pageEl.innerHTML = `<h4>Provenance-Tracked Classification of the Iris Dataset</h4><p class="au">Anonymous Authors</p>`
        + `<h5>4 Results</h5><p>On the 45 test samples the model reaches an accuracy of ${v("acc")}, trained for ${v("epochs")} epochs, with a macro-averaged F1 of ${v("f1")}. `
        + `<span class="rw ${S.sentState}">${esc(S.sentence)}</span></p>`
        + `<figure>${curve()}<figcaption>Figure 3: Training loss of the best configuration.</figcaption></figure>`;
    } else {
      pageEl.innerHTML = `<h5>References</h5>` + REFS.map(([k, t]) => `<p class="ref${S.cite === "done" && k === "smith2023probing" ? " bad" : ""}">${esc(t)}</p>`).join("");
    }
    sideEl.innerHTML = SIDES[S.side]();
  }
  const SIDES = {
    current: () => `<div class="h">Acadus</div><div class="ok">All 26 results are current</div><div>2 producers, 35 bindings in paper/</div>`,
    stale: () => `<div class="h">Acadus</div><div class="bad appear">16 results are stale</div>`
      + `<div class="item appear"><span><b>acc</b> ${OLD.acc}</span><span>inputs changed</span></div>`
      + `<div class="item appear"><span><b>f1</b> ${OLD.f1}</span><span>inputs changed</span></div>`
      + `<div class="item appear"><span><b>fig_loss</b> figure</span><span>inputs changed</span></div>`
      + `<div class="appear">and 13 more from scripts/train.py</div><div class="btn primary appear" data-btn="regen">Regenerate stale</div>`,
    running: () => `<div class="h">Acadus</div><div>Running <b>train</b> with acadus-exp</div><div class="bar"><i data-bar></i></div><div>local, Python 3.12</div>`,
    regenerated: () => `<div class="h">Acadus</div><div class="ok appear">All 26 results are current</div>`
      + `<div class="item appear"><span><b>acc</b></span><span>${OLD.acc} to ${NEW.acc}</span></div>`
      + `<div class="item appear"><span><b>f1</b></span><span>${OLD.f1} to ${NEW.f1}</span></div><div class="appear">train finished, run recorded</div>`,
    review: () => `<div class="h">Acadus</div><div class="bad appear">1 sentence to review</div>`
      + `<div class="diff appear"><del>${esc(SENT_OLD)}</del><br><ins>${esc(SENT_NEW)}</ins></div>`
      + `<div class="row2 appear"><div class="btn primary" data-btn="accept">Accept</div><div class="btn">Reject</div></div>`,
    reviewed: () => `<div class="h">Acadus</div><div class="ok appear">Sentence updated in paper/main.tex</div><div class="appear">The old wording stays in the history.</div>`,
    checking: () => `<div class="h">Acadus</div><div>Checking 6 references in Crossref, OpenAlex and arXiv</div><div class="bar"><i data-bar></i></div>`,
    checked: () => `<div class="h">Acadus</div><div class="ok appear">5 references found as cited</div>`
      + `<div class="bad appear">smith2023probing not found</div><div class="appear">No source matches its title. Check the entry or remove it.</div>`,
  };
  const press = (name) => { const b = sideEl.querySelector(`[data-btn="${name}"]`); if (b) b.classList.add("press"); };
  const fill = () => requestAnimationFrame(() => { const b = sideEl.querySelector("[data-bar]"); if (b) b.style.width = "100%"; });
  const cap = (t) => { capEl.textContent = t; };

  // Each scene: a starting state and steps of [wait in ms, change].
  const SCENES = [
    { start: () => ({ ...fresh() }), steps: [
      [0, () => cap("Every number in the paper matches the run that produced it.")],
      [900, () => { S.mark = 7; S.caret = true; }],
      [700, () => { S.typed = "20"; }], [160, () => { S.typed = "2"; }], [160, () => { S.typed = ""; }],
      [260, () => { S.typed = "4"; }], [200, () => { S.typed = "40"; cap("You change MAX_EPOCHS in the training script and save."); }],
      [1300, () => { S.caret = false; S.valState = "stale"; S.side = "stale"; cap("Acadus marks the 16 results that came from that script, in the paper and in the panel, and says why: its inputs changed."); }],
      [4200, null],
    ] },
    { start: () => ({ ...fresh(), typed: NEW.epochs, mark: 7, valState: "stale", side: "stale" }), steps: [
      [0, () => cap("One click reruns the script through acadus-exp, on this machine or on a cluster.")],
      [1200, () => press("regen")],
      [350, () => { S.side = "running"; }], [30, fill],
      [1900, () => { S.vals = NEW; S.valState = "fresh"; S.curve = "short"; S.side = "regenerated"; cap("The new values go into the paper, the figure is redrawn, and the run is recorded with its fingerprint."); }],
      [4300, null],
    ] },
    { start: () => ({ ...fresh(), file: "tex", typed: NEW.epochs, vals: NEW, curve: "short", sentState: "proposed", side: "review" }), steps: [
      [0, () => cap("A new number can make the sentence around it wrong. Acadus proposes a rewording and changes nothing until you accept it.")],
      [3400, () => press("accept")],
      [350, () => { S.sentence = SENT_NEW; S.sentState = ""; S.side = "reviewed"; cap("You accept it, and the paper reads true again."); }],
      [4000, null],
    ] },
    { start: () => ({ ...fresh(), file: "bib", page: "refs", side: "checking" }), steps: [
      [0, () => cap("Before you submit, Acadus looks up every entry of the bibliography.")],
      [100, fill],
      [1900, () => { S.cite = "done"; S.mark = 10; S.side = "checked"; cap("Entries that no source knows are flagged, so a made-up or mistyped reference does not reach the reviewers."); }],
      [4400, null],
    ] },
  ];
  const sceneLength = (sc) => sc.steps.reduce((t, [w]) => t + w, 0);

  let current = 0, timers = [], auto = !reduced, visible = false;
  const clear = () => { timers.forEach(clearTimeout); timers = []; };
  function play(i, fromUser) {
    clear();
    current = i;
    tabs.forEach((t, k) => { t.setAttribute("aria-selected", String(k === i)); t.tabIndex = k === i ? 0 : -1; });
    const sc = SCENES[i];
    tabs[i].style.setProperty("--dur", sceneLength(sc) + "ms");
    // Restart the progress bar of the tab.
    const bar = tabs[i].querySelector("i"); bar.style.animation = "none"; void bar.offsetWidth; bar.style.animation = "";
    S = sc.start();
    if (reduced) { sc.steps.forEach(([, f]) => f && f()); render(); return; }
    render();
    let t = 0;
    sc.steps.forEach(([wait, f]) => {
      t += wait;
      timers.push(setTimeout(() => { if (f) { f(); if (f !== fill && !String(f).includes("press(")) render(); } }, t));
    });
    if (auto && visible) timers.push(setTimeout(() => play((i + 1) % SCENES.length), t));
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => play(i, true));
    t.addEventListener("keydown", (e) => {
      const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (k) { e.preventDefault(); const j = (i + k + tabs.length) % tabs.length; tabs[j].focus(); play(j, true); }
    });
  });
  if (reduced) demo.classList.add("manual");
  new IntersectionObserver(([e]) => {
    const was = visible; visible = e.isIntersecting;
    demo.classList.toggle("paused", !visible);
    if (visible && !was) play(current);
    if (!visible) clear();
  }, { threshold: 0.35 }).observe(demo);
  S = SCENES[0].start(); render();
})();
