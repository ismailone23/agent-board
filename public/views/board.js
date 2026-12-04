import { api, h, clear, toast, modal, pill, timeAgo, STATUS_COLUMNS, STATUS_PILL } from "../lib.js";

export async function renderBoard(content, { state, navigate, reloadProjects }) {
  clear(content);

  const { tasks } = await api("GET", "/tasks");
  let filtered = tasks ?? [];
  let projectFilter = "";
  let search = "";

  const applyFilters = () => {
    filtered = (tasks ?? []).filter((t) =>
      (!projectFilter || t.project_id === projectFilter) &&
      (!search || t.title.toLowerCase().includes(search.toLowerCase())),
    );
    draw();
  };

  const projectSelect = h("select", {
    class: "select",
    style: { width: "auto" },
    onchange: (e) => { projectFilter = e.target.value; applyFilters(); },
  }, h("option", { value: "" }, "All projects"),
    state.projects.map((p) => h("option", { value: p.id }, `${p.key} · ${p.name}`)));

  const searchInput = h("input", {
    class: "input",
    placeholder: "Search tasks…",
    style: { width: "220px" },
    oninput: (e) => { search = e.target.value; applyFilters(); },
  });

  const newBtn = h("button", { class: "btn primary", onclick: () => openNewTask(state, reloadProjects, refresh) }, "+ New task");

  const topbar = h("div", { class: "topbar" },
    h("div", {}, h("h1", {}, "Board"), h("div", { class: "sub" }, "Shared work queue for humans and agents")),
    h("div", { class: "grow" }),
    projectSelect, searchInput, newBtn,
  );

  const boardEl = h("div", { class: "board" });
  content.append(topbar, boardEl);

  function draw() {
    clear(boardEl);
    // Always show the working path; only show the rest when they hold work.
    const CORE = new Set(["ready", "in_progress", "review"]);
    for (const col of STATUS_COLUMNS) {
      const items = filtered.filter((t) => t.status === col.key);
      if (!items.length && !CORE.has(col.key)) continue;
      const body = h("div", { class: "column-body" });
      if (!items.length) body.append(h("div", { class: "empty tiny", style: { padding: "12px 10px" } }, "—"));
      for (const t of items) body.append(taskCard(t, navigate));
      boardEl.append(h("div", { class: "column" },
        h("div", { class: "column-head" },
          h("span", {}, col.label),
          h("span", { class: "count" }, items.length)),
        body,
      ));
    }
    if (!boardEl.children.length) {
      boardEl.append(h("div", { class: "empty" }, "No tasks match."));
    }
  }

  draw();

  // Live refresh: re-fetch when anything changes.
  const onEvent = () => refresh();
  let timer;
  function refresh() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const res = await api("GET", "/tasks");
        tasks.length = 0;
        tasks.push(...(res.tasks ?? []));
        applyFilters();
      } catch { /* transient */ }
    }, 250);
  }
  document.addEventListener("factory:event", onEvent);
  // Clean listener when view is replaced.
  const observer = new MutationObserver(() => {
    if (!document.body.contains(boardEl)) {
      document.removeEventListener("factory:event", onEvent);
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

function taskCard(t, navigate) {
  return h("div", { class: "task-card", onclick: () => navigate("task", t.id) },
    h("div", { class: "task-card-row" },
      h("div", { class: `prio prio-${t.priority}` }),
      h("div", { style: { flex: 1, minWidth: 0 } },
        h("div", { class: "t-title" }, t.title),
        h("div", { class: "t-meta" },
          h("span", { class: "pill tiny" }, t.project_key),
          t.agent_name ? h("span", { class: "pill purple tiny" }, "◈ " + t.agent_name) : null,
          t.assignee_name ? h("span", { class: "pill tiny" }, t.assignee_name) : null,
          t.pr_url ? h("a", { class: "pill blue tiny", href: t.pr_url, target: "_blank", onclick: (e) => e.stopPropagation() }, "PR") : null,
          (t.labels || []).slice(0, 2).map((l) => h("span", { class: "pill tiny" }, l)),
        ),
      ),
    ),
  );
}

function openNewTask(state, reloadProjects, done) {
  if (!state.projects.length) {
    toast("Create a project first", "err");
    return;
  }
  const projectSel = h("select", { class: "select" },
    state.projects.map((p) => h("option", { value: p.id }, `${p.key} · ${p.name}`)));
  const title = h("input", { class: "input", placeholder: "Short, actionable title" });
  const spec = h("textarea", { class: "textarea", placeholder: "Spec, acceptance criteria, links…" });
  const priority = h("select", { class: "select" },
    h("option", { value: "1" }, "Urgent"), h("option", { value: "2" }, "High"),
    h("option", { value: "3", selected: true }, "Normal"), h("option", { value: "4" }, "Low"));

  const draftBtn = h("button", { class: "btn sm", type: "button" }, "Draft spec");
  draftBtn.onclick = async () => {
    if (!title.value.trim()) { toast("Write a title first", "err"); title.focus(); return; }
    const label = draftBtn.textContent;
    draftBtn.disabled = true; draftBtn.textContent = "Drafting…";
    try {
      const projectId = projectSel.value;
      const { draft, source } = await api("POST", "/drafts/task", {
        project_id: projectId,
        title: title.value.trim(),
      });
      if (!spec.value.trim()) spec.value = draft.spec || "";
      if (!title.value.trim() && draft.title) title.value = draft.title;
      toast(source === "model" ? "Spec drafted — review it" : "Starter spec added — edit it");
    } catch (err) { toast(err.message, "err"); }
    finally { draftBtn.disabled = false; draftBtn.textContent = label; }
  };

  const form = h("div", {},
    h("label", { class: "field" }, h("span", {}, "Project"), projectSel),
    h("label", { class: "field" }, h("span", {}, "Title"), title),
    h("label", { class: "field" },
      h("span", { style: { display: "flex", alignItems: "center", justifyContent: "space-between" } },
        "Spec", draftBtn),
      spec),
    h("label", { class: "field" }, h("span", {}, "Priority"), priority),
  );

  const m = modal("New task", form, [
    { label: "Cancel", onClick: () => m.close() },
    {
      label: "Create", kind: "primary", onClick: async () => {
        if (!title.value.trim()) { toast("Title is required", "err"); return; }
        try {
          await api("POST", "/tasks", {
            project_id: projectSel.value,
            title: title.value.trim(),
            spec: spec.value,
            priority: Number(priority.value),
          });
          m.close();
          toast("Task created");
          done();
        } catch (err) { toast(err.message, "err"); }
      },
    },
  ]);
  setTimeout(() => title.focus(), 60);
}
