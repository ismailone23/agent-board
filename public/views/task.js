import { api, h, clear, toast, timeAgo, pill, money, compact, modal, confirmDialog, STATUS_COLUMNS, STATUS_PILL, initials } from "../lib.js";

export async function renderTask(content, { state, navigate, id }) {
  clear(content);

  let data;
  try {
    data = await api("GET", `/tasks/${id}`);
  } catch (err) {
    content.append(h("div", { class: "empty" }, err.status === 404 ? "Task not found" : err.message));
    return;
  }

  let { task, runs, artifacts, comments, events } = data;

  const header = h("div", { class: "topbar" },
    h("div", {},
      h("button", { class: "page-back", onclick: () => navigate("board") }, "← Board"),
      h("h1", {}, task.title),
      h("div", { class: "sub", style: { display: "flex", gap: "7px", alignItems: "center", flexWrap: "wrap", marginTop: "7px" } },
        h("span", { class: "pill" }, task.project_key),
        h("span", { class: `pill ${STATUS_PILL[task.status] || ""}` }, task.status.replace("_", " ")),
        h("span", { class: "pill" }, "priority " + task.priority),
        task.agent_name ? h("span", { class: "pill purple" }, "◈ " + task.agent_name) : null,
        task.pr_url ? h("a", { class: "pill blue", href: task.pr_url, target: "_blank" }, "↗ pull request") : null,
      ),
    ),
    h("div", { class: "grow" }),
    h("div", { class: "topbar-actions" },
      h("button", { class: "btn", onclick: () => copyPrompt(id) }, "⧉ Copy as prompt"),
    ),
  );

  const grid = h("div", { class: "detail-grid" });
  const left = h("div", {});
  const right = h("div", {});

  /* ------------------------------------------------- left: spec, runs, proof */
  left.append(
    h("div", { class: "card", style: { marginBottom: "16px" } },
      h("h3", { class: "section-title" }, "Spec"),
      task.spec
        ? h("div", { class: "spec" }, task.spec)
        : h("div", { class: "empty tiny" }, "No spec provided."),
    ),
  );

  const runsCard = h("div", { class: "card", style: { marginBottom: "16px" } },
    h("h3", { class: "section-title" }, `Runs (${runs.length})`));
  if (!runs.length) runsCard.append(h("div", { class: "empty tiny" }, "No runs yet."));
  for (const r of runs) {
    runsCard.append(h("div", { class: "run-row" },
      h("div", { class: "r-main" },
        h("div", { class: "r-title" },
          h("b", {}, r.agent_name || "agent"), " · ", r.model || "—", " · ", r.harness || "—"),
        h("div", { class: "r-meta" },
          timeAgo(r.started_at), " · ",
          compact(Number(r.tokens_in || 0) + Number(r.tokens_out || 0)), " tokens · ",
          money(r.cost_usd),
          r.summary ? " · " + r.summary : ""),
      ),
      h("span", { class: `pill ${r.status === "passed" ? "green" : r.status === "failed" ? "red" : "amber"}` }, r.status),
    ));
  }
  left.append(runsCard);

  if (artifacts.length) {
    const artCard = h("div", { class: "card", style: { marginBottom: "16px" } },
      h("h3", { class: "section-title" }, `Proof / Artifacts (${artifacts.length})`));
    for (const a of artifacts) {
      artCard.append(h("div", { style: { padding: "6px 0", borderBottom: "1px solid var(--border)" } },
        h("span", { class: "pill blue" }, a.kind), " ",
        h("a", { href: a.url, target: "_blank" }, a.url),
      ));
    }
    left.append(artCard);
  }

  /* --------------------------------------------- right: controls + timeline */
  const statusSel = h("select", { class: "select" },
    STATUS_COLUMNS.map((c) => h("option", { value: c.key, selected: c.key === task.status }, c.label)));
  statusSel.onchange = async (e) => {
    try {
      await api("PATCH", `/tasks/${id}`, { status: e.target.value });
      toast("Status updated");
      renderTask(content, { state, navigate, id });
    } catch (err) {
      toast(err.message, "err");
      e.target.value = task.status;
    }
  };

  const prInput = h("input", { class: "input", placeholder: "https://github.com/…/pull/123", value: task.pr_url || "" });
  const branchInput = h("input", { class: "input", placeholder: "feature/branch-name", value: task.branch || "" });
  const saveBtn = h("button", { class: "btn", onclick: async () => {
    try {
      await api("PATCH", `/tasks/${id}`, { pr_url: prInput.value || null, branch: branchInput.value || null });
      toast("Saved");
    } catch (err) { toast(err.message, "err"); }
  } }, "Save links");

  right.append(
    h("div", { class: "card", style: { marginBottom: "16px" } },
      h("h3", { class: "section-title" }, "Controls"),
      h("label", { class: "field" }, h("span", {}, "Status"), statusSel),
      h("label", { class: "field" }, h("span", {}, "Branch"), branchInput),
      h("label", { class: "field" }, h("span", {}, "PR URL"), prInput),
      h("div", { style: { display: "flex", gap: "8px", alignItems: "center" } },
        saveBtn,
        h("button", {
          class: "btn danger",
          title: "Delete this task for good",
          onclick: async () => {
            const sure = await confirmDialog({
              title: "Delete this task?",
              body: `"${task.title}" and its runs, comments and history will be removed. This cannot be undone. To keep the record, move it to Cancelled instead.`,
              confirmLabel: "Delete task",
              cancelLabel: "Keep it",
            });
            if (!sure) return;
            try {
              await api("DELETE", `/tasks/${id}`);
              toast("Task deleted");
              navigate("board");
            } catch (err) { toast(err.message, "err"); }
          },
        }, "Delete task")),
    ),
  );

  const evCard = h("div", { class: "card", style: { marginBottom: "16px" } },
    h("h3", { class: "section-title" }, "Timeline"));
  const tl = h("div", { class: "timeline" });
  if (!events.length) tl.append(h("div", { class: "empty tiny" }, "No events."));
  for (const e of events.slice(0, 20)) {
    tl.append(h("div", { class: "ev" },
      h("span", { class: "when" }, timeAgo(e.ts)),
      h("div", { class: "what" },
        h("b", {}, e.actor_name || e.actor_type), " ", e.verb,
        e.payload?.from ? ` (${e.payload.from} → ${e.payload.to})` : ""),
    ));
  }
  evCard.append(tl);
  right.append(evCard);

  const cCard = h("div", { class: "card" },
    h("h3", { class: "section-title" }, `Comments (${comments.length})`));
  for (const c of comments) {
    const head = c.author_type === "agent" ? "agent" : c.author_type;
    const body = h("div", { class: "c-body" }, c.body);
    cCard.append(h("div", { class: "comment" },
      h("div", { class: "c-head" },
        h("span", { class: `pill ${c.author_type === "agent" ? "purple" : "blue"}` }, head),
        h("span", { class: "muted tiny" }, timeAgo(c.created_at))),
      body,
    ));
  }
  const cInput = h("textarea", { class: "textarea", placeholder: "Add a comment…", style: { minHeight: "70px", marginTop: "10px" } });
  const cBtn = h("button", { class: "btn primary sm", style: { marginTop: "8px" }, onclick: async () => {
    if (!cInput.value.trim()) return;
    try {
      await api("POST", `/tasks/${id}/comments`, { body: cInput.value });
      cInput.value = "";
      renderTask(content, { state, navigate, id });
    } catch (err) { toast(err.message, "err"); }
  } }, "Comment");
  cCard.append(cInput, cBtn);
  right.append(cCard);

  grid.append(left, right);
  content.append(header, grid);
}

/** Fetch a ready-made prompt and put it on the clipboard, with a preview modal. */
async function copyPrompt(id) {
  try {
    const { prompt } = await api("GET", `/tasks/${id}/prompt`);
    try {
      await navigator.clipboard.writeText(prompt);
      toast("Prompt copied — paste it into any agent");
    } catch {
      // Clipboard blocked; show it so the user can copy manually.
      const box = h("pre", { class: "spec", style: { maxHeight: "55vh", overflow: "auto" } }, prompt);
      const m = modal("Task prompt", box, [
        { label: "Close", onClick: () => m.close() },
      ]);
      m.box.classList.add("wide");
    }
  } catch (err) {
    toast(err.message, "err");
  }
}
