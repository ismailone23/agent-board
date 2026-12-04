import { api, h, clear, toast, modal, confirmDialog, timeAgo, pill, STATUS_PILL } from "../lib.js";

const DOC_LABELS = {
  architecture: "Architecture",
  conventions: "Conventions",
  testing: "Testing",
  deployment: "Deployment",
  security: "Security",
  glossary: "Glossary",
};

export async function renderProjects(content, { state, navigate, reloadProjects }) {
  clear(content);

  const { projects } = await api("GET", "/projects");

  const topbar = h("div", { class: "topbar" },
    h("div", {},
      h("h1", {}, "Projects"),
      h("div", { class: "sub" }, "Mission, non-goals and context that ground every agent")),
    h("div", { class: "grow" }),
    h("button", {
      class: "btn primary",
      onclick: () => openNewProject(() => { reloadProjects?.(); renderProjects(content, { state, navigate, reloadProjects }); }),
    }, "+ New project"),
  );

  content.append(topbar);

  if (!projects.length) {
    content.append(h("div", { class: "card" },
      h("div", { class: "empty" }, "No projects yet. Create one to hold the context your agents work from.")));
    return;
  }

  const grid = h("div", { class: "stat-grid", style: { gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" } });
  for (const p of projects) {
    const hasMission = !!p.mission?.trim();
    const nonGoals = (p.out_of_scope ?? []).length;
    const docCount = Object.values(p.docs ?? {}).filter((v) => String(v ?? "").trim()).length;

    grid.append(h("div", { class: "card", style: { cursor: "pointer" }, onclick: () => navigate("project", p.id) },
      h("div", { style: { display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" } },
        h("span", { class: "pill blue" }, p.key),
        h("span", { style: { fontWeight: 700, fontSize: "15px" } }, p.name),
      ),
      p.description ? h("div", { class: "muted tiny", style: { marginBottom: "10px" } }, p.description) : null,
      hasMission
        ? h("div", { class: "tiny", style: { marginBottom: "10px", lineHeight: 1.5 } }, p.mission)
        : h("div", { class: "pill amber tiny", style: { marginBottom: "10px" } }, "no mission defined"),
      h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } },
        h("span", { class: "pill" }, `${p.task_count} tasks`),
        h("span", { class: "pill green" }, `${p.done_count} done`),
        h("span", { class: "pill" }, `${p.skill_count ?? 0} skills`),
        nonGoals ? h("span", { class: "pill amber" }, `${nonGoals} non-goals`) : null,
        docCount ? h("span", { class: "pill blue" }, `${docCount} docs`) : h("span", { class: "pill amber" }, "no docs"),
      ),
    ));
  }
  content.append(grid);
}

export async function renderProject(content, { state, navigate }) {
  clear(content);

  let data;
  try {
    data = await api("GET", `/projects/${state.projectId ?? ""}`);
  } catch {
    content.append(h("div", { class: "empty" }, "Project not found"));
    return;
  }
  const { project, tasks, skills, docKeys } = data;

  const topbar = h("div", { class: "topbar" },
    h("button", { class: "btn sm", onclick: () => navigate("projects") }, "← Projects"),
    h("div", {},
      h("h1", {}, project.name),
      h("div", { class: "sub" },
        h("span", { class: "pill blue" }, project.key), " ",
        h("span", { class: "muted" }, `${tasks.length} tasks · ${skills.length} skills`))),
    h("div", { class: "grow" }),
    h("div", { class: "topbar-actions" },
      h("button", {
        class: "btn",
        onclick: () => openProjectDocs(project, docKeys, () => renderProject(content, { state, navigate })),
      }, "Edit docs"),
      h("button", {
        class: "btn danger",
        onclick: async () => {
          const sure = await confirmDialog({
            title: `Delete ${project.key}?`,
            body: `This removes ${project.name}, its ${tasks.length} task(s), and all runs, comments and history. This cannot be undone.`,
            confirmLabel: "Delete project",
            cancelLabel: "Keep it",
          });
          if (!sure) return;
          try {
            await api("DELETE", `/projects/${project.id}`);
            toast("Project deleted");
            navigate("projects");
          } catch (err) { toast(err.message, "err"); }
        },
      }, "Delete project"),
    ),
  );

  const grid = h("div", { class: "detail-grid" });
  const left = h("div", {});
  const right = h("div", {});

  // If the grounding is incomplete, say so at the top with the fix one click away.
  const missing = [];
  if (!project.mission?.trim()) missing.push("a mission");
  if (!(project.out_of_scope ?? []).length) missing.push("non-goals");
  if (!Object.values(project.docs ?? {}).some((v) => String(v ?? "").trim())) missing.push("context docs");
  if (missing.length && tasks.some((t) => ["ready", "in_progress", "review"].includes(t.status))) {
    const list = missing.length === 1
      ? missing[0]
      : missing.slice(0, -1).join(", ") + " or " + missing[missing.length - 1];
    left.append(h("div", { class: "alert warn" },
      h("span", { class: "a-icon" }, "⚠"),
      h("div", { class: "a-body" },
        h("b", {}, `Agents are working without ${list}`),
        "Ready tasks are already visible to them. Add the context so they don't guess."),
      h("button", {
        class: "btn sm",
        onclick: () => openProjectDocs(project, docKeys, () => renderProject(content, { state, navigate })),
      }, "Add context"),
    ));
  }

  left.append(h("div", { class: "card", style: { marginBottom: "16px" } },
    h("h3", { class: "section-title" }, "Mission"),
    project.mission
      ? h("div", { class: "spec" }, project.mission)
      : h("div", { class: "empty tiny" }, "No mission yet. Agents will work without knowing what this product is for."),
  ));

  const nonGoals = h("div", { class: "card", style: { marginBottom: "16px" } },
    h("h3", { class: "section-title" }, `Out of scope (${(project.out_of_scope ?? []).length})`));
  if ((project.out_of_scope ?? []).length) {
    nonGoals.append(h("div", { class: "muted tiny", style: { marginBottom: "8px" } },
      "This is how an agent recognises a plausible request as drift."));
    for (const item of project.out_of_scope) {
      nonGoals.append(h("div", { class: "ev" },
        h("span", { class: "pill red", style: { flex: "none" } }, "✕"),
        h("div", { class: "what" }, item)));
    }
  } else {
    nonGoals.append(h("div", { class: "empty tiny" }, "No non-goals. Without them, almost any feature looks in scope."));
  }
  left.append(nonGoals);

  const docsCard = h("div", { class: "card" },
    h("h3", { class: "section-title" }, "Context documents"));
  const docs = project.docs ?? {};
  const present = Object.entries(docs).filter(([, v]) => String(v ?? "").trim());
  if (!present.length) {
    docsCard.append(h("div", { class: "empty tiny" }, "No documents yet."));
  } else {
    for (const [key, val] of present) {
      docsCard.append(h("div", { style: { padding: "10px 0", borderBottom: "1px solid var(--border)" } },
        h("div", { style: { fontSize: "12px", color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".05em", marginBottom: "5px" } },
          DOC_LABELS[key] || key),
        h("div", { class: "spec", style: { padding: "9px" } }, String(val))));
    }
  }
  left.append(docsCard);

  const skillsCard = h("div", { class: "card", style: { marginBottom: "16px" } },
    h("h3", { class: "section-title" }, `Project skills (${skills.length})`));
  if (!skills.length) {
    skillsCard.append(h("div", { class: "empty tiny" }, "No project-scoped skills."));
  }
  for (const s of skills) {
    skillsCard.append(h("div", { class: "ev" },
      h("div", { class: "what" }, h("b", {}, s.name), " ", h("span", { class: "muted mono tiny" }, s.version)),
      h("span", { class: `pill ${s.status === "certified" ? "green" : s.status === "deprecated" ? "red" : ""}` }, s.status)));
  }
  right.append(skillsCard);

  const taskCard = h("div", { class: "card" },
    h("h3", { class: "section-title" }, `Tasks (${tasks.length})`));
  const byStatus = {};
  for (const t of tasks) (byStatus[t.status] ??= []).push(t);
  for (const [status, items] of Object.entries(byStatus)) {
    taskCard.append(h("div", { style: { marginTop: "8px" } },
      h("span", { class: `pill ${STATUS_PILL[status] || ""}` }, `${status} · ${items.length}`)));
    for (const t of items) {
      taskCard.append(h("div", {
        class: "ev", style: { cursor: "pointer" },
        onclick: () => navigate("task", t.id),
      }, h("div", { class: "what" }, t.title)));
    }
  }
  right.append(taskCard);

  grid.append(left, right);
  content.append(topbar, grid);
}

function openNewProject(done) {
  const key = h("input", { class: "input", placeholder: "PAY" });
  const name = h("input", { class: "input", placeholder: "Payments Platform" });
  const desc = h("input", { class: "input", placeholder: "One line about this project" });
  const mission = h("textarea", { class: "textarea", style: { minHeight: "70px" }, placeholder: "What this product is for. Be concrete." });
  const nonGoals = h("textarea", { class: "textarea", style: { minHeight: "70px" }, placeholder: "One per line. Things a reasonable person would ask for but you must never build." });
  const docsEls = {};
  const docsWrap = h("div", {});
  for (const [k, label] of Object.entries(DOC_LABELS)) {
    docsEls[k] = h("textarea", { class: "textarea", style: { minHeight: "60px" }, placeholder: `${label}…` });
    docsWrap.append(h("label", { class: "field" }, h("span", {}, label), docsEls[k]));
  }

  /* ------------------------------------------------------- draft with AI */
  const draftBtn = h("button", { class: "btn", type: "button" }, "Draft with AI");
  const hint = h("div", { class: "muted tiny", style: { marginTop: "6px" } });
  let meta = null;
  fetch("/api/drafts/meta", { credentials: "same-origin" })
    .then((r) => r.json())
    .then((m) => {
      meta = m;
      hint.textContent = m.provider
        ? `Drafts are generated by ${m.provider}. Review and edit anything before saving.`
        : "No model configured — Draft fills a structured starter you can edit. Set OPENAI_API_KEY or ANTHROPIC_API_KEY to generate real drafts.";
    })
    .catch(() => { hint.textContent = "Drafting unavailable."; });

  draftBtn.onclick = async () => {
    if (!name.value.trim()) { toast("Give the project a name first", "err"); name.focus(); return; }
    const label = draftBtn.textContent;
    draftBtn.disabled = true;
    draftBtn.textContent = "Drafting…";
    try {
      const { draft, source, warning } = await api("POST", "/drafts", {
        name: name.value.trim(),
        description: desc.value.trim(),
        key: key.value.trim(),
      });
      // Fill only what the person has not already written, so their words win.
      if (!mission.value.trim()) mission.value = draft.mission || "";
      if (!nonGoals.value.trim() && draft.out_of_scope?.length) {
        nonGoals.value = draft.out_of_scope.join("\n");
      }
      for (const [k, el] of Object.entries(docsEls)) {
        if (!el.value.trim() && draft.docs?.[k]) el.value = draft.docs[k];
      }
      if (!key.value.trim() && name.value.trim()) {
        // Suggest a short key: "Payments Platform" -> PAY, "Billing" -> BILLING.
        const words = name.value.trim().split(/\s+/).filter(Boolean);
        const first = words[0].replace(/[^A-Za-z0-9]/g, "");
        const guess = (words.length > 1 ? first.slice(0, 3) : first).toUpperCase();
        if (guess.length >= 2 && guess.length <= 10) key.value = guess;
      }
      docsSection.open = true;
      toast(source === "model" ? "Drafted by AI — review and edit" : "Starter draft added — edit it, then create");
      if (warning) hint.textContent = warning;
    } catch (err) {
      toast(err.message, "err");
    } finally {
      draftBtn.disabled = false;
      draftBtn.textContent = label;
    }
  };

  const docsSection = h("details", { style: { marginBottom: "12px" } },
    h("summary", { style: { cursor: "pointer", fontSize: "12.5px", color: "var(--accent)", marginBottom: "10px" } },
      "Context documents (optional, but this is what makes agents useful)"),
    docsWrap);

  const form = h("div", {},
    h("div", { class: "draft-bar" },
      h("div", {},
        h("div", { style: { fontWeight: 650, marginBottom: "2px" } }, "Fill it in automatically"),
        h("div", { class: "muted tiny" }, "Start with a name and a line about the project. Draft writes the mission, non-goals and docs for you to edit.")),
      draftBtn,
    ),
    hint,
    h("label", { class: "field" }, h("span", {}, "Name"), name),
    h("label", { class: "field" }, h("span", {}, "Description"), desc),
    h("div", { style: { display: "flex", alignItems: "flex-end", gap: "10px" } },
      h("label", { class: "field", style: { flex: 1, marginBottom: 0 } },
        h("span", {}, "Key"),
        key,
        h("span", { class: "hint" }, "Short uppercase code, e.g. PAY. Filled from the name.")),
    ),
    h("label", { class: "field" }, h("span", {}, "Mission"), mission),
    h("label", { class: "field" }, h("span", {}, "Out of scope — one per line"), nonGoals),
    docsSection,
  );

  const m = modal("New project", form, [
    { label: "Cancel", onClick: () => m.close() },
    {
      label: "Create project", kind: "primary", onClick: async () => {
        if (!key.value.trim() || !name.value.trim()) { toast("Key and name are required", "err"); return; }
        const docs = {};
        for (const [k, el] of Object.entries(docsEls)) {
          if (el.value.trim()) docs[k] = el.value.trim();
        }
        try {
          await api("POST", "/projects", {
            key: key.value.trim().toUpperCase(),
            name: name.value.trim(),
            description: desc.value,
            mission: mission.value,
            out_of_scope: nonGoals.value.split("\n").map((s) => s.trim()).filter(Boolean),
            docs,
          });
          m.close(); toast("Project created"); done();
        } catch (err) { toast(err.message, "err"); }
      },
    },
  ]);
  m.box.classList.add("wide");
  setTimeout(() => name.focus(), 60);
}

function openProjectDocs(project, docKeys, done) {
  const mission = h("textarea", { class: "textarea", style: { minHeight: "70px" } }, project.mission || "");
  const nonGoals = h("textarea", {
    class: "textarea", style: { minHeight: "70px" },
  }, (project.out_of_scope ?? []).join("\n"));

  const docsEls = {};
  const keys = [...new Set([...(docKeys || Object.keys(DOC_LABELS)), ...Object.keys(project.docs ?? {})])];
  for (const k of keys) {
    docsEls[k] = h("textarea", { class: "textarea", style: { minHeight: "60px" } }, project.docs?.[k] ?? "");
  }

  const docsWrap = h("div", {});
  for (const [k, el] of Object.entries(docsEls)) {
    docsWrap.append(h("label", { class: "field" }, h("span", {}, DOC_LABELS[k] || k), el));
  }

  const form = h("div", {},
    h("label", { class: "field" }, h("span", {}, "Mission"), mission),
    h("label", { class: "field" }, h("span", {}, "Out of scope — one per line"), nonGoals),
    h("div", { style: { fontSize: "12px", color: "var(--muted)", margin: "14px 0 8px" } }, "Context documents"),
    docsWrap,
  );

  const m = modal("Project context", form, [
    { label: "Cancel", onClick: () => m.close() },
    {
      label: "Save", kind: "primary", onClick: async () => {
        const docs = {};
        for (const [k, el] of Object.entries(docsEls)) if (el.value.trim()) docs[k] = el.value.trim();
        try {
          await api("PATCH", `/projects/${project.id}`, {
            mission: mission.value,
            out_of_scope: nonGoals.value.split("\n").map((s) => s.trim()).filter(Boolean),
            docs,
          });
          m.close(); toast("Saved"); done();
        } catch (err) { toast(err.message, "err"); }
      },
    },
  ]);
}
