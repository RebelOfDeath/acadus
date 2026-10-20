// The test extension's page script: one nav entry and one view, listing the memos from its own JSON route.
AcadusExt.register({
  name: "testext",
  nav: [{ path: "memos", label: "Memos" }],
  views: {
    memos: async () => {
      const { api, esc, sectionHead } = AcadusExt.ui;
      const { memos } = await api.x("testext").get("/memos");
      return `${sectionHead("Memos", memos.length)}${memos.map((m) => `<p>${esc(m.title)}</p>`).join("")}`;
    },
  },
});
