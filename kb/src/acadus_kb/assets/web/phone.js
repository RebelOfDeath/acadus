// The phone layout: a top bar, tabs at the bottom, a menu sheet, sections that fold, and tables shown as cards.
// app.js and server.js call it after they draw. It does nothing in a wide window, and phone.css holds the styles.
// A section folds when it carries data-fold="open" or data-fold="closed" and its first child is its heading.
(() => {
  "use strict";
  const mq = window.matchMedia("(max-width: 820px)");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${d}</svg>`;
  const ICONS = {
    today: svg('<path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"/>'),
    papers: svg('<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>'),
    concepts: svg('<path d="M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4"/>'),
    ask: svg('<path d="M4 4h16v12H11l-5 4v-4H4z"/>'),
    menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
    search: svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/>'),
    back: svg('<path d="M15 5l-7 7 7 7"/>'),
    key: svg('<circle cx="8" cy="12" r="4"/><path d="M12 12h9M18 12v4"/>'),
    ledger: svg('<path d="M5 3h14v18H5zM9 8h6M9 12h6M9 16h3"/>'),
  };
  const make = (tag, id, label) => {
    const el = document.createElement(tag);
    el.id = id;
    el.className = "ph";
    if (label) el.setAttribute("aria-label", label);
    return el;
  };
  const top = make("header", "ph-top");
  const tabs = make("nav", "ph-tabs", "Main");
  const menu = make("dialog", "ph-menu", "Menu");
  document.body.prepend(top);
  document.body.append(tabs, menu);

  // Places ----------------------------------------------------------------
  // Each history entry gets a number, so going back returns to where the list was scrolled.
  const scrolls = new Map();
  let entry = 0, last = 0, settled = false, returning = false;
  function place() {
    const known = history.state?.acadusEntry;
    returning = known !== undefined && known !== entry;
    if (known === undefined) {
      entry = ++last;
      history.replaceState({ ...(history.state || {}), acadusEntry: entry }, "");
    } else { entry = known; last = Math.max(last, known); }
    settled = false;
  }
  if (mq.matches) history.scrollRestoration = "manual";
  place();
  window.addEventListener("hashchange", place);
  window.addEventListener("scroll", () => { if (settled) scrolls.set(entry, window.scrollY); }, { passive: true });
  function restore() {
    if (mq.matches && returning && scrolls.has(entry)) window.scrollTo(0, scrolls.get(entry));
    returning = false;
    settled = true;
  }

  // Bars and menu -----------------------------------------------------------
  // { name, back, search, tabs: [{ href, label, icon, current }], badge, groups: [{ title, open, items: [{ href, label, note, count, current }], html }] }
  function shell(s) {
    top.innerHTML = `${s.back ? `<a class="ph-back" href="${esc(s.back.href)}">${ICONS.back}<span>${esc(s.back.label)}</span></a>`
      : `<a class="ph-brand" href="${esc(s.tabs[0].href)}">Acadus<i>.</i></a><span class="ph-name">${esc(s.name)}</span>`}
      ${s.search ? `<button class="ph-icon" data-action="palette" aria-label="Search">${ICONS.search}</button>` : ""}`;
    const inTabs = s.tabs.some((t) => t.current);
    tabs.innerHTML = s.tabs.map((t) => `<a href="${esc(t.href)}"${t.current ? ' aria-current="page"' : ""}>${ICONS[t.icon] || ""}<span>${esc(t.label)}</span></a>`).join("")
      + `<button type="button" data-ph="menu" aria-haspopup="dialog"${inTabs ? "" : ' aria-current="true"'}>${ICONS.menu}<span>Menu${s.badge ? ` <b>${esc(s.badge)}</b>` : ""}</span></button>`;
    const open = new Map([...menu.querySelectorAll("details")].map((d) => [d.dataset.title, d.open]));
    const hadFocus = menu.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    menu.innerHTML = `<div class="ph-sheet"><div class="ph-sheet-head"><h2>Menu</h2><button type="button" data-ph="close">Close</button></div>
      ${s.groups.map((g) => {
        const body = (g.items || []).map((i) => `<a class="ph-link" href="${esc(i.href)}"${i.current ? ' aria-current="page"' : ""}>
          <span>${esc(i.label)}${i.note ? `<small>${esc(i.note)}</small>` : ""}</span>${i.count ? `<b>${esc(i.count)}</b>` : ""}</a>`).join("") + (g.html || "");
        return g.title ? `<details data-title="${esc(g.title)}"${open.get(g.title) ?? g.open ? " open" : ""}><summary>${esc(g.title)}</summary>${body}</details>` : `<div>${body}</div>`;
      }).join("")}</div>`;
    if (hadFocus) menu.querySelector(`[data-action="${hadFocus}"]`)?.focus();
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(document.documentElement).getPropertyValue("--paper").trim());
  }
  document.addEventListener("click", (e) => {
    const act = e.target.closest?.("[data-ph]")?.dataset.ph;
    if (act === "menu") menu.showModal();
    else if (act === "close" || e.target === menu || e.target.closest?.("#ph-menu a")) menu.close();
    const back = e.target.closest?.(".ph-back");
    if (back && entry > 1) { e.preventDefault(); history.back(); }
  });
  mq.addEventListener("change", () => { if (menu.open) menu.close(); });

  // Folding -----------------------------------------------------------------
  const folds = new Map();     // what the person opened or closed, kept while the page is loaded
  let ids = 0;
  function fold(el) {
    const head = el.firstElementChild;
    if (!head || el.dataset.folds || el.children.length < 2) return;
    el.dataset.folds = "1";
    el.classList.add("ph-fold");
    const title = head.matches(".section-head, .lane-head, .ph-head") ? head.querySelector("h2, .nm") : head;
    const linked = head.matches(".tnode");
    const key = `${location.hash.split("?")[0]} ${el.closest("article[id]")?.id || ""} ${(linked ? title : title.firstChild || title).textContent.trim()}`;     // not the line under a filter's heading, which changes
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ph-toggle";
    if (linked) {
      btn.setAttribute("aria-label", `Concepts under ${head.querySelector(".l").textContent}`);
      head.append(btn);
    } else {
      btn.append(...title.childNodes);
      title.append(btn);
    }
    head.classList.add("ph-fold-head");
    el.id ||= `ph-fold-${++ids}`;
    btn.setAttribute("aria-controls", el.id);
    const set = (open) => { el.classList.toggle("shut", !open); btn.setAttribute("aria-expanded", String(open)); };
    set(folds.get(key) ?? el.dataset.fold === "open");
    btn.addEventListener("click", () => { const open = el.classList.contains("shut"); folds.set(key, open); set(open); });
  }
  // A table becomes a list of cards: each cell carries its column's name.
  function cards(table) {
    const names = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim());
    for (const tr of table.querySelectorAll("tbody tr")) {
      [...tr.children].forEach((td, i) => {
        if (i && names[i]) td.dataset.label = names[i];
        if (!td.textContent.trim() && !td.children.length) td.classList.add("ph-blank");
      });
    }
  }
  function layout(root) {
    if (!mq.matches || !root) return;
    root.querySelectorAll(".table").forEach(cards);
    root.querySelectorAll("[data-fold]").forEach(fold);
    root.querySelectorAll(".trail").forEach((t) => { t.scrollLeft = t.scrollWidth; });
  }
  window.AcadusPhone = { is: () => mq.matches, onChange: (f) => mq.addEventListener("change", f), shell, layout, restore };
})();
