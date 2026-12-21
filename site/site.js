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
  // Two versions of the map exist (wide, and top to bottom for phones); CSS shows one, and the one with a size
  // is the one drawn.
  const maps = [...document.querySelectorAll(".loopmap")].map((map) => ({ map, parts: [] }));
  for (const { map, parts: mapParts } of maps) {
    if (reduced) break;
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
  function drawMap(r, mapParts) {
    if (!r || !mapParts.length) return;
    const vh = innerHeight;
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
  // Every position is read first and every style written after, so a frame forces one layout at most.
  function frame() {
    ticking = false;
    const vh = innerHeight;
    const r = loop.getBoundingClientRect();
    const shown = maps.find(({ map }) => map.getBoundingClientRect().width > 0);
    const mapRect = shown ? shown.map.getBoundingClientRect() : null;
    let best = 0, bestDist = Infinity;
    steps.forEach((s, k) => {
      const b = s.getBoundingClientRect();
      const d = Math.abs(b.top + b.height / 2 - vh / 2);
      if (d < bestDist) { bestDist = d; best = k; }
    });
    if (!reduced) root.style.setProperty("--squeeze", Math.min(1, scrollY / vh).toFixed(3));
    const span = r.height - vh;
    loop.style.setProperty("--loop", Math.min(1, Math.max(0, -r.top / (span > 0 ? span : 1))).toFixed(4));
    setStage(best);
    drawMap(mapRect, shown ? shown.parts : []);
  }
  const schedule = () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } };
  addEventListener("scroll", schedule, { passive: true });
  // On a narrow screen the loop diagram scrolls sideways; then it takes the focus, so the keyboard can scroll it.
  const diagram = document.querySelector(".diagram");
  const fitDiagram = () => {
    if (!diagram) return;
    const scrolls = diagram.scrollWidth > diagram.clientWidth + 1;
    if (scrolls) diagram.tabIndex = 0; else diagram.removeAttribute("tabindex");
  };
  addEventListener("resize", () => { fitDiagram(); schedule(); });
  fitDiagram();
  // ?at=<fraction> jumps to that point of the page, for screenshots and review.
  const at = parseFloat(new URLSearchParams(location.search).get("at"));
  if (at >= 0 && at <= 1) { root.style.scrollBehavior = "auto"; scrollTo(0, at * (root.scrollHeight - innerHeight)); }
  frame();
})();

// The globe beside the hero: a turning sphere of points with the stages of the research loop and the
// tools Acadus works with. Every few seconds a red line traces a number in the paper back through the
// run, the code and the idea to the literature, which is what Acadus keeps linked. Drag to turn it;
// click a name to open its page in the guide. The names come from the list of links beside the canvas,
// which is also the way in for the keyboard and screen readers: it takes one Tab stop, the arrow keys
// move between names, and the globe turns to show the focused one. The Pause button stops the motion,
// and with reduced motion it stands still.
(() => {
  const canvas = document.querySelector(".globe");
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext("2d");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const TAU = Math.PI * 2;

  const links = [...document.querySelectorAll(".globe-links a")];
  const pair = (a) => [a.textContent.trim(), a.getAttribute("href")];
  const STAGES = links.filter((a) => a.hasAttribute("data-stage")).map(pair);
  const TOOLS = links.filter((a) => !a.hasAttribute("data-stage")).map(pair);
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
    // A narrow screen leaves less room beside the sphere for the names, so the sphere is smaller there.
    R = Math.min(W * (W < 520 ? 0.25 : 0.32), (H - 30) * 0.42); cx = W / 2; cy = (H - 24) / 2;
  };

  let yaw = 0.4, pitch = -0.32, spin = 0.00006, paused = false, turnTo = null;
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

  // Trace timing: 4.8 s drawing, 2.2 s holding, 1.2 s fading, 3 s waiting.
  const CYCLE = 11200, DRAW = 4800, HOLD = 2200, FADE = 1200;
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
    const dt = Math.min(64, time - (last || time));
    if (turnTo !== null) {
      // Turn the shortest way to the focused name, then stop.
      const d = Math.atan2(Math.sin(turnTo - yaw), Math.cos(turnTo - yaw));
      yaw += Math.abs(d) < 0.01 ? d : d * Math.min(1, dt / 120);
      if (Math.abs(d) < 0.01) turnTo = null;
    } else if (!dragging && !paused && !reduced) yaw += spin * dt;
    last = time;
    draw(paused && stoppedAt ? stoppedAt : time);
    const moving = turnTo !== null || (!paused && !reduced);
    if (visible && moving && !document.hidden) raf = requestAnimationFrame(tick);
  };
  let stoppedAt = 0;
  const start = () => { if (!raf) { last = 0; raf = requestAnimationFrame(tick); } };
  const redraw = () => { if (!raf) draw(paused && stoppedAt ? stoppedAt : performance.now()); };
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
      redraw();
      return;
    }
    const n = at(e);
    if (n !== hover) { hover = n; canvas.classList.toggle("over", !!n); redraw(); }
  });
  const end = (e) => {
    if (!dragging) return;
    dragging = false; canvas.classList.remove("dragging");
    if (!moved) { const n = at(e); if (n) location.href = n.href; }
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", () => { dragging = false; canvas.classList.remove("dragging"); });
  canvas.addEventListener("pointerleave", () => { if (!dragging && hover) { hover = null; canvas.classList.remove("over"); redraw(); } });

  // Keyboard: one Tab stop for the list, arrow keys, Home and End move between the names.
  let focusAt = 0;
  links.forEach((a, i) => {
    a.tabIndex = i === 0 ? 0 : -1;
    a.dataset.hint = `${i + 1} of ${links.length}. Arrow keys for the others.`;
    a.addEventListener("focus", () => {
      links[focusAt].tabIndex = -1; focusAt = i; a.tabIndex = 0;
      hover = byName[a.textContent.trim()] || null;
      if (hover) {
        // The yaw that puts this name at the front of the globe.
        turnTo = Math.atan2(-hover.v[0], hover.v[2]);
        if (reduced) { yaw = turnTo; turnTo = null; redraw(); } else start();
      }
    });
    a.addEventListener("blur", () => { hover = null; redraw(); });
    a.addEventListener("keydown", (e) => {
      const k = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      let j = null;
      if (k) j = (i + k + links.length) % links.length;
      if (e.key === "Home") j = 0;
      if (e.key === "End") j = links.length - 1;
      if (j !== null) { e.preventDefault(); links[j].focus(); }
    });
  });

  // Pause: the globe moves for longer than five seconds, so it can be stopped (WCAG 2.2.2).
  const still = document.querySelector(".hero-globe .still");
  if (still && !reduced) {
    still.hidden = false;
    still.addEventListener("click", () => {
      paused = !paused;
      still.textContent = paused ? "Play" : "Pause";
      still.setAttribute("aria-label", paused ? "Play the globe" : "Pause the globe");
      if (paused) stoppedAt = performance.now(); else { stoppedAt = 0; start(); }
    });
  }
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


// The product window under the hero: the iris example in an editor or in a Claude Code session, beside
// the compiled paper. Four scenes play in turn while the window is on screen: a result goes stale, it is
// regenerated, the sentence around the new number is reviewed, and the bibliography is checked. The
// numbers are the iris example's at 200 and 40 epochs. With reduced motion each scene shows its end state.
// Choosing a scene or pressing Pause stops the autoplay. Screen readers hear a scene's summary once, when
// someone picks it, and not every step of it.
(() => {
  const demo = document.querySelector(".demo");
  if (!demo) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const q = (s) => demo.querySelector(s);
  const mainEl = q("[data-main]"), statusEl = q("[data-status]"), titleEl = q("[data-title]"), capEl = q("[data-cap]");
  const winEl = q(".win"), panelEl = q("#demo-panel"), saidEl = q("[data-said]"), stillEl = q(".still");
  const sceneTabs = [...demo.querySelectorAll(".demo-tabs button")];
  const hostTabs = [...demo.querySelectorAll(".hosts button")];
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");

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

  let host = "editor", S;
  const base = () => ({ file: "train", typed: OLD.epochs, caret: false, mark: 0, modified: false, vals: OLD, valState: "",
    curve: "long", sentence: SENT_OLD, sentState: "", page: "results", cite: null, panel: "current", acs: "current",
    chat: [], input: "" });

  // ---- The editor's files ----
  const FILES = { train: "scripts/train.py", tex: "paper/main.tex", bib: "paper/references.bib" };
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
        ...wrap(S.sentence, 42), "",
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
  function wrap(text, n) {
    const out = []; let line = "";
    for (const w of text.split(" ")) { if ((line + " " + w).trim().length > n) { out.push(line.trim()); line = w; } else line += " " + w; }
    if (line.trim()) out.push(line.trim());
    return out.map(esc);
  }

  // ---- The PDF ----
  const v = (k) => `<span class="v ${S.valState}">${S.vals[k]}</span>`;
  const curve = () => {
    // The loss falls and levels off over 200 epochs; at 40 epochs it stops while still falling.
    const n = S.curve === "long" ? 200 : 40, pts = [];
    for (let e = 0; e <= n; e += n / 40) pts.push([8 + (e / 200) * 300, 80 - 68 * (1 - Math.exp(-e / 28))]);
    return `<svg viewBox="0 0 320 92" aria-hidden="true"><path d="M8 8 V84 H312" fill="none" stroke="#9a958a" stroke-width="1"/>`
      + `<polyline points="${pts.map((p) => p.map((x) => x.toFixed(1)).join(",")).join(" ")}" fill="none" stroke="#1b1a17" stroke-width="1.6"/>`
      + `<text x="312" y="91" font-size="8" text-anchor="end" fill="#66625a">epoch ${n}</text></svg>`;
  };
  const pdf = () => `<div class="pdfpane">${host === "editor" ? `<div class="etabs"><span class="on">main.pdf</span></div>` : ""}<div class="pdf"><div class="page">`
    + (S.page === "results"
      ? `<p class="pt">Provenance-Tracked Classification of the Iris Dataset</p><p class="au">Anonymous Authors</p>`
        + `<p class="ph">4 Results</p><p>On the 45 test samples the model reaches an accuracy of ${v("acc")}, trained for ${v("epochs")} epochs, with a macro-averaged F1 of ${v("f1")}. `
        + `<span class="rw ${S.sentState}">${esc(S.sentence)}</span></p>`
        + `<figure>${curve()}<figcaption>Figure 3: Training loss of the best configuration.</figcaption></figure>`
      : `<p class="ph">References</p>` + REFS.map(([k, t]) => `<p class="ref${S.cite === "done" && k === "smith2023probing" ? " bad" : ""}">${esc(t)}</p>`).join(""))
    + `</div></div></div>`;

  // ---- Editor chrome ----
  const ICON = {
    files: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M5 2.5h6l4 4V17a.5.5 0 0 1-.5.5h-9.5a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5z"/><path d="M11 2.5v4h4"/></svg>',
    search: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8.5" cy="8.5" r="5"/><path d="M12.5 12.5 17 17"/></svg>',
    branch: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="6" cy="4.5" r="2"/><circle cx="6" cy="15.5" r="2"/><circle cx="14" cy="7" r="2"/><path d="M6 6.5v7M14 9c0 3-8 2-8 4.5"/></svg>',
    acadus: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor"><path d="M5 26 L14 6 L23 26 M9 19 H19" stroke-width="3.4"/><rect x="25" y="21.5" width="4.5" height="4.5" fill="#f2431b" stroke="none"/></svg>',
  };
  const tree = () => {
    const f = (name, d, opts = {}) => `<div class="f${opts.dir ? " dir" : ""}${opts.sel ? " sel" : ""}" style="--d:${d}">${name}${opts.m ? '<span class="m">M</span>' : ""}${opts.dot ? '<span class="dot"></span>' : ""}</div>`;
    const sel = (k) => S.file === k;
    return `<div class="tree"><div class="h">EXPLORER</div>`
      + f("iris-classification", 0, { dir: true }) + f(".acadus", 1, { dir: true }) + f("manifest.yaml", 2)
      + f("data", 1, { dir: true }) + f("iris.csv", 2)
      + f("paper", 1, { dir: true }) + f("main.tex", 2, { sel: sel("tex"), dot: S.valState === "stale" }) + f("references.bib", 2, { sel: sel("bib"), dot: S.cite === "done" })
      + f("results", 1, { dir: true }) + f("metrics.json", 2)
      + f("scripts", 1, { dir: true }) + f("eda.py", 2) + f("train.py", 2, { sel: sel("train"), m: S.modified })
      + `</div>`;
  };
  const PANELS = {
    current: () => `<div class="lead ok">All 26 results in the paper are current</div><div>2 producers, 35 bindings in paper/main.tex</div>`,
    stale: () => `<div class="lead bad appear">16 results are stale: scripts/train.py changed</div>`
      + `<div class="rows appear"><span><b>acc</b>${OLD.acc}</span><span><b>f1</b>${OLD.f1}</span><span><b>fig_loss</b>figure</span><span>and 13 more</span></div>`
      + `<div class="foot2 appear"><span class="btn primary" data-btn="regen">Regenerate stale</span><span>Why stale?</span></div>`,
    running: () => `<div class="lead">Running <b>train</b> with acadus-exp on this machine</div><div class="foot2"><span class="pbar"><i data-bar></i></span><span>16 results</span></div>`,
    regenerated: () => `<div class="lead ok appear">All 26 results in the paper are current</div>`
      + `<div class="rows appear"><span><b>acc</b>${OLD.acc} to ${NEW.acc}</span><span><b>f1</b>${OLD.f1} to ${NEW.f1}</span><span><b>fig_loss</b>redrawn</span></div><div class="appear">Run recorded with its fingerprint.</div>`,
    review: () => `<div class="lead bad appear">1 sentence to review in paper/main.tex</div>`
      + `<div class="diff appear"><del>${esc(SENT_OLD)}</del> <ins>${esc(SENT_NEW)}</ins></div>`
      + `<div class="foot2 appear"><span class="btn primary" data-btn="accept">Accept</span><span class="btn">Reject</span></div>`,
    reviewed: () => `<div class="lead ok appear">Sentence updated in paper/main.tex</div><div class="appear">The old wording stays in the file's history.</div>`,
    checking: () => `<div class="lead">Checking 6 references in Crossref, OpenAlex and arXiv</div><div class="foot2"><span class="pbar"><i data-bar></i></span></div>`,
    checked: () => `<div class="lead ok appear">5 references found as cited</div><div class="bad appear">smith2023probing: no source has this title. Check the entry or remove it.</div>`,
  };
  function renderEditor() {
    mainEl.className = "win-main ed";
    titleEl.textContent = "iris-classification";
    mainEl.innerHTML = `<div class="act"><span class="on">${ICON.files}</span><span>${ICON.search}</span><span>${ICON.branch}</span><span>${ICON.acadus}</span></div>`
      + tree()
      + `<div class="editor"><div class="etabs">${Object.entries(FILES).map(([k, p]) => `<span class="${S.file === k ? "on" : ""}">${p.split("/").pop()}${k === "train" && S.modified ? " ●" : ""}</span>`).join("")}</div>`
      + `<div class="code">${files[S.file]().map((l, i) => `<div class="ln${S.mark === i + 1 ? " hl" : ""}" data-n="${i + 1}"><span>${l || " "}</span></div>`).join("")}</div></div>`
      + pdf()
      + `<div class="panel"><div class="ptabs"><span>PROBLEMS</span><span>OUTPUT</span><span class="on">ACADUS</span></div><div class="pbody">${PANELS[S.panel]()}</div></div>`;
    const acs = { current: "Acadus: all current", stale: "Acadus: 16 stale", running: "Acadus: running train", checking: "Acadus: checking citations" }[S.acs] || "Acadus: all current";
    statusEl.innerHTML = `<span>main</span><span class="acs${S.acs === "stale" ? " stale" : ""}">${acs}</span><span class="sp hide-s">Ln ${S.mark || 1}, Col ${S.file === "train" ? 15 : 1}</span><span class="hide-s">Python 3.12</span><span class="hide-s">UTF-8</span>`;
  }

  // ---- Claude Code session ----
  const you = (t) => ({ k: "you", t }), tool = (name, note) => ({ k: "tool", name, note }), say = (t) => ({ k: "say", t }), pdiff = (a, b) => ({ k: "diff", a, b });
  const C0 = [you("I set MAX_EPOCHS to 40 in scripts/train.py. Is the paper still right?"), tool("acadus_status"),
    say("No. 16 results in the paper came from scripts/train.py and are now stale, among them the accuracy (84.44%), the F1 score (0.8565) and the loss figure. Should I rerun train?")];
  const C1 = [...C0, you("Yes, rerun it."), tool("acadus_regenerate_all_stale", "train finished in 0.8 s"),
    say("Done. Accuracy went from 84.44% to 75.56% and F1 from 0.8565 to 0.7639. One sentence no longer holds: paper/main.tex still says 200 epochs are enough for the loss to settle.")];
  const C2 = [...C1, say("I suggest this wording:"), pdiff(SENT_OLD, SENT_NEW)];
  function renderClaude() {
    mainEl.className = "win-main cc";
    titleEl.textContent = "iris-classification: claude";
    const line = (m) => m.k === "you" ? `<div class="you appear">${esc(m.t)}</div>`
      : m.k === "tool" ? `<div class="tool appear">used <b>${m.name}</b>${m.note ? `, ${esc(m.note)}` : ""}</div>`
      : m.k === "diff" ? `<div class="tdiff appear"><del>- ${esc(m.a)}</del><ins>+ ${esc(m.b)}</ins></div>`
      : `<div class="say appear">${esc(m.t)}</div>`;
    mainEl.innerHTML = `<div class="term"><div class="tlog">${S.chat.map(line).join("")}</div>`
      + `<div class="tin">${esc(S.input)}${S.caret ? '<span class="caret"></span>' : ""}</div><div class="thint">acadus plugin connected</div></div>` + pdf();
    statusEl.innerHTML = `<span>~/iris-classification</span><span class="acs${S.acs === "stale" ? " stale" : ""}">${S.acs === "stale" ? "16 results stale" : S.acs === "running" ? "running train" : "paper current"}</span><span class="sp hide-s">MCP: acadus, acadus-exp, acadus-kb</span>`;
  }
  const render = () => (host === "editor" ? renderEditor() : renderClaude());

  // ---- Scenes ----
  const press = (name) => () => { const b = mainEl.querySelector(`[data-btn="${name}"]`); if (b) b.classList.add("press"); return "dom"; };
  const fill = () => { requestAnimationFrame(() => { const b = mainEl.querySelector("[data-bar]"); if (b) b.style.width = "100%"; }); return "dom"; };
  const cap = (t) => { capEl.textContent = t; };
  // Typing into the prompt box, then sending it.
  const typed = (text, then) => {
    const steps = [[0, () => { S.caret = true; S.input = ""; }]];
    for (let i = 3; i < text.length + 3; i += 3) steps.push([45, () => { S.input = text.slice(0, i); }]);
    steps.push([350, () => { S.caret = false; S.input = ""; S.chat = [...S.chat, you(text)]; if (then) then(); }]);
    return steps;
  };
  const SCENES = [
    {
      editor: { start: () => ({}), steps: [
        [0, () => cap("Every number in the paper matches the run that produced it.")],
        [900, () => { S.mark = 7; S.caret = true; }],
        [700, () => { S.typed = "20"; }], [160, () => { S.typed = "2"; }], [160, () => { S.typed = ""; }],
        [260, () => { S.typed = "4"; }], [200, () => { S.typed = "40"; S.modified = true; cap("You change MAX_EPOCHS in the training script and save."); }],
        [1300, () => { S.caret = false; S.valState = "stale"; S.panel = "stale"; S.acs = "stale"; cap("Acadus marks the 16 results that came from that script, in the paper, the file tree, the panel and the status bar, and says why."); }],
        [4300, null] ] },
      claude: { start: () => ({ typed: NEW.epochs }), steps: [
        [0, () => cap("In Claude Code you ask in plain words, and Claude uses the Acadus tools to answer.")],
        [700, null], ...typed(C0[0].t),
        [500, () => { S.chat = [...S.chat, C0[1]]; }],
        [900, () => { S.valState = "stale"; S.acs = "stale"; S.chat = [...S.chat, C0[2]]; cap("Claude finds the 16 stale results and asks before running anything."); }],
        [4300, null] ] },
    },
    {
      editor: { start: () => ({ typed: NEW.epochs, mark: 7, modified: true, valState: "stale", panel: "stale", acs: "stale" }), steps: [
        [0, () => cap("One click reruns the script through acadus-exp, on this machine or on a cluster.")],
        [1200, press("regen")],
        [350, () => { S.panel = "running"; S.acs = "running"; }], [30, fill],
        [1900, () => { S.vals = NEW; S.valState = "fresh"; S.curve = "short"; S.panel = "regenerated"; S.acs = "current"; cap("The new values go into the paper, the figure is redrawn, and the run is recorded with its fingerprint."); }],
        [4300, null] ] },
      claude: { start: () => ({ typed: NEW.epochs, valState: "stale", acs: "stale", chat: C0 }), steps: [
        [0, () => cap("You say yes, and Claude reruns what is stale.")],
        [600, null], ...typed("Yes, rerun it."),
        [400, () => { S.acs = "running"; S.chat = [...S.chat, tool("acadus_regenerate_all_stale", "running train")]; }],
        [1700, () => { S.chat = [...S.chat.slice(0, -1), C1[4], C1[5]]; S.vals = NEW; S.valState = "fresh"; S.curve = "short"; S.acs = "current"; cap("The paper updates, and Claude names the sentence that the new number made wrong."); }],
        [4600, null] ] },
    },
    {
      editor: { start: () => ({ file: "tex", typed: NEW.epochs, vals: NEW, curve: "short", sentState: "proposed", panel: "review", mark: 7 }), steps: [
        [0, () => cap("A new number can make the sentence around it wrong. Acadus proposes a rewording and changes nothing until you accept it.")],
        [3400, press("accept")],
        [350, () => { S.sentence = SENT_NEW; S.sentState = ""; S.panel = "reviewed"; cap("You accept it, and the paper reads true again."); }],
        [4000, null] ] },
      claude: { start: () => ({ typed: NEW.epochs, vals: NEW, curve: "short", sentState: "proposed", chat: C1 }), steps: [
        [0, () => cap("Claude proposes new wording as a diff, and edits nothing until you agree.")],
        [500, () => { S.chat = C2; }],
        [1600, null], ...typed("Apply it."),
        [500, () => { S.chat = [...S.chat, tool("Edit", "paper/main.tex")]; }],
        [700, () => { S.sentence = SENT_NEW; S.sentState = ""; S.chat = [...S.chat, say("Updated paper/main.tex. The number and the sentence now agree.")]; cap("You agree, and the paper reads true again."); }],
        [4000, null] ] },
    },
    {
      editor: { start: () => ({ file: "bib", page: "refs", panel: "checking", acs: "checking" }), steps: [
        [0, () => cap("Before you submit, Acadus looks up every entry of the bibliography.")],
        [100, fill],
        [1900, () => { S.cite = "done"; S.mark = 10; S.panel = "checked"; S.acs = "current"; cap("Entries that no source knows are flagged, so a made-up or mistyped reference does not reach the reviewers."); }],
        [4400, null] ] },
      claude: { start: () => ({ page: "refs" }), steps: [
        [0, () => cap("Before you submit, ask Claude to check the bibliography.")],
        [500, null], ...typed("Check my citations before I submit."),
        [500, () => { S.chat = [...S.chat, tool("acadus_check_citations", "6 entries in paper/references.bib")]; }],
        [1500, () => { S.cite = "done"; S.chat = [...S.chat, say("5 of 6 entries match a published paper. smith2023probing does not: no source in Crossref, OpenAlex or arXiv has its title. Is it a real paper, or should I remove it?")]; cap("Entries that no source knows are flagged, so a made-up or mistyped reference does not reach the reviewers."); }],
        [4400, null] ] },
    },
  ];
  // The scenes play at 1.5 times the durations written in SCENES, so there is time to read each step.
  const PACE = 1.5;
  const length = (steps) => steps.reduce((t, [w]) => t + w * PACE, 0);

  let current = 0, timers = [], visible = false;
  let auto = !reduced;
  const clear = () => { timers.forEach(clearTimeout); timers = []; };
  // The scene's summary: its last caption, which says what the scene shows.
  // Found by running the scene's steps on a scratch state; the window is rendered again right after.
  const summary = (i) => {
    const keep = capEl.textContent, saved = S;
    S = { ...base(), ...SCENES[i][host].start() };
    SCENES[i][host].steps.forEach(([, f]) => { if (f) f(); });
    const text = capEl.textContent;
    capEl.textContent = keep; S = saved;
    return text;
  };
  function play(i, said) {
    clear();
    current = i;
    sceneTabs.forEach((t, k) => { t.setAttribute("aria-selected", String(k === i)); t.tabIndex = k === i ? 0 : -1; });
    const sc = SCENES[i][host];
    const hostName = hostTabs.find((b) => b.dataset.host === host).textContent;
    const sum = summary(i);
    panelEl.setAttribute("aria-labelledby", `host-${host} scene-${i}`);
    winEl.setAttribute("aria-label", `Scene ${i + 1} of ${SCENES.length}, ${sceneTabs[i].textContent.slice(1)}, ${hostName.toLowerCase()}: ${sum}`);
    if (said) saidEl.textContent = sum;
    sceneTabs[i].style.setProperty("--dur", length(sc.steps) + "ms");
    const bar = sceneTabs[i].querySelector("i"); bar.style.animation = "none"; void bar.offsetWidth; bar.style.animation = "";
    S = { ...base(), ...sc.start() };
    if (reduced) { sc.steps.forEach(([, f]) => f && f()); S.caret = false; render(); return; }
    render();
    let t = 0;
    sc.steps.forEach(([wait, f]) => {
      t += wait * PACE;
      if (f) timers.push(setTimeout(() => { if (f() !== "dom") render(); }, t));
    });
    if (auto && visible) timers.push(setTimeout(() => play((i + 1) % SCENES.length), t));
  }
  // The ARIA tabs pattern: arrow keys move and select, Home and End go to the ends.
  const keys = (list, act) => list.forEach((b, i) => b.addEventListener("keydown", (e) => {
    const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    let j = null;
    if (k) j = (i + k + list.length) % list.length;
    if (e.key === "Home") j = 0;
    if (e.key === "End") j = list.length - 1;
    if (j !== null) { e.preventDefault(); list[j].focus(); act(j); }
  }));
  const stop = () => {
    if (!auto) return;
    auto = false; demo.classList.add("manual");
    if (stillEl) { stillEl.textContent = "Play"; stillEl.setAttribute("aria-label", "Play the scenes"); }
  };
  const choose = (i) => { stop(); play(i, true); };
  sceneTabs.forEach((t, i) => t.addEventListener("click", () => choose(i)));
  keys(sceneTabs, choose);
  const setHost = (h) => {
    host = h;
    hostTabs.forEach((b) => { const on = b.dataset.host === h; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; });
    stop();
    play(current, true);
  };
  hostTabs.forEach((b) => b.addEventListener("click", () => setHost(b.dataset.host)));
  keys(hostTabs, (j) => setHost(hostTabs[j].dataset.host));
  if (reduced) demo.classList.add("manual");
  // Pause: the scenes play for longer than five seconds, so they can be stopped (WCAG 2.2.2).
  if (stillEl && !reduced) {
    stillEl.hidden = false;
    stillEl.addEventListener("click", () => {
      if (auto) { stop(); clear(); return; }
      auto = true; demo.classList.remove("manual");
      stillEl.textContent = "Pause"; stillEl.setAttribute("aria-label", "Pause the scenes");
      play(current);
    });
  }
  new IntersectionObserver(([e]) => {
    const was = visible; visible = e.isIntersecting;
    demo.classList.toggle("paused", !visible);
    if (visible && !was) play(current);
    if (!visible) clear();
  }, { threshold: 0.35 }).observe(demo);
  S = { ...base() }; render();
})();
