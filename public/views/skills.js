import { api, h, clear, toast, modal, confirmDialog, timeAgo } from "../lib.js";

const STATUS_PILL = { draft: "", certified: "green", deprecated: "red" };

export async function renderSkills(content, { state, navigate }) {
  clear(content);

  const [skillsRes, driftRes] = await Promise.all([
    api("GET", "/skills"),
    api("GET", "/skills/drift"),
  ]);
  const skills = skillsRes.skills ?? [];
  const drift = driftRes.drift ?? [];

  const topbar = h("div", { class: "topbar" },
    h("div", {},
      h("h1", {}, "Skills"),
      h("div", { class: "sub" }, "Versioned workflows every factory step runs through")),
    h("div", { class: "grow" }),
    h("button", { class: "btn primary", onclick: () => openNewSkill(state, () => renderSkills(content, { state, navigate })) }, "+ Add skill"),
  );

  content.append(topbar);

  // Drift is the headline metric: one version per skill should be in use.
  if (drift.length) {
    const card = h("div", { class: "card", style: { marginBottom: "16px", borderColor: "color-mix(in srgb, var(--amber) 40%, var(--border))" } },
      h("h3", { class: "section-title", style: { color: "var(--amber)" } }, `⚠ Skill drift — ${drift.length} skill(s) with multiple versions`));
    for (const d of drift) {
      card.append(h("div", { style: { padding: "7px 0", borderBottom: "1px solid var(--border)" } },
        h("span", { style: { fontWeight: 600 } }, d.name), " ",
        h("span", { class: "pill amber" }, `${d.versions} versions`), " ",
        h("span", { class: "muted tiny mono" }, (d.version_list || []).join(", ")),
      ));
    }
    card.append(h("div", { class: "muted tiny", style: { marginTop: "9px" } },
      "Drift means factories disagree about the process. Consolidate to one certified version."));
    content.append(card);
  }

  const card = h("div", { class: "card" });
  if (!skills.length) {
    card.append(h("div", { class: "empty" }, "No skills yet. Add the workflows your agents run."));
  } else {
    const table = h("table", { class: "table" },
      h("thead", {}, h("tr", {},
        h("th", {}, "Skill"), h("th", {}, "Version"), h("th", {}, "Status"),
        h("th", {}, "Scope"), h("th", {}, "Owner"), h("th", {}, "Uses"), h("th", {}, ""))));
    const tbody = h("tbody", {});
    for (const s of skills) {
      tbody.append(h("tr", {},
        h("td", {},
          h("div", { style: { fontWeight: 600 } }, s.name),
          s.description ? h("div", { class: "muted tiny" }, s.description) : null),
        h("td", { class: "mono" }, s.version),
        h("td", {}, h("span", { class: `pill ${STATUS_PILL[s.status] || ""}` }, s.status)),
        h("td", {}, s.project_key
          ? h("span", { class: "pill" }, s.project_key)
          : h("span", { class: "pill blue" }, "global")),
        h("td", { class: "muted" }, s.owner_name || "—"),
        h("td", {}, s.usage_count),
        h("td", { style: { textAlign: "right", whiteSpace: "nowrap" } },
          h("button", { class: "btn sm", onclick: () => openSkill(state, s.id, () => renderSkills(content, { state, navigate })) }, "Open"),
          " ",
          s.status !== "deprecated"
            ? h("button", {
                class: "btn sm",
                onclick: async () => {
                  const next = s.status === "certified" ? "deprecated" : "certified";
                  try {
                    await api("PATCH", `/skills/${s.id}`, { status: next });
                    toast(`${s.name}@${s.version} → ${next}`);
                    renderSkills(content, { state, navigate });
                  } catch (err) { toast(err.message, "err"); }
                },
              }, s.status === "certified" ? "Deprecate" : "Certify")
            : null,
          " ",
          h("button", {
            class: "btn sm danger",
            title: s.usage_count > 0
              ? `Used by ${s.usage_count} run(s). Deleting removes that attribution.`
              : "Delete this version",
            onclick: async () => {
              const inUse = s.usage_count > 0
                ? ` ${s.usage_count} run(s) will lose their record of having used it.`
                : "";
              const sure = await confirmDialog({
                title: `Delete ${s.name}@${s.version}?`,
                body: `The instructions are removed permanently.${inUse} To keep the history, deprecate it instead.`,
                confirmLabel: "Delete skill",
                cancelLabel: "Keep it",
              });
              if (!sure) return;
              try {
                await api("DELETE", `/skills/${s.id}`);
                toast(`${s.name}@${s.version} deleted`);
                renderSkills(content, { state, navigate });
              } catch (err) { toast(err.message, "err"); }
            },
          }, "Delete"),
        ),
      ));
    }
    table.append(tbody);
    card.append(h("div", { class: "table-scroll" }, table));
  }
  content.append(card);
}

function openNewSkill(state, done) {
  const name = h("input", { class: "input", placeholder: "code-review" });
  const version = h("input", { class: "input", value: "1.0.0" });
  const desc = h("input", { class: "input", placeholder: "What this skill does" });
  const bodyEl = h("textarea", { class: "textarea", placeholder: "The full instructions the agent follows…" });
  const status = h("select", { class: "select" },
    h("option", { value: "draft" }, "Draft"), h("option", { value: "certified" }, "Certified"));
  const project = h("select", { class: "select" },
    h("option", { value: "" }, "Global (all projects)"),
    (state.projects ?? []).map((p) => h("option", { value: p.id }, `${p.key} · ${p.name}`)));

  const form = h("div", {},
    h("label", { class: "field" }, h("span", {}, "Name"), name),
    h("label", { class: "field" }, h("span", {}, "Version"), version),
    h("label", { class: "field" }, h("span", {}, "Description"), desc),
    h("label", { class: "field" }, h("span", {}, "Scope"), project),
    h("label", { class: "field" }, h("span", {}, "Status"), status),
    h("label", { class: "field" }, h("span", {}, "Instructions"), bodyEl),
  );

  const m = modal("Add skill", form, [
    { label: "Cancel", onClick: () => m.close() },
    {
      label: "Create", kind: "primary", onClick: async () => {
        try {
          await api("POST", "/skills", {
            name: name.value.trim(),
            version: version.value.trim() || "1.0.0",
            description: desc.value,
            body: bodyEl.value,
            status: status.value,
            project_id: project.value || null,
          });
          m.close(); toast("Skill created"); done();
        } catch (err) { toast(err.message, "err"); }
      },
    },
  ]);
  setTimeout(() => name.focus(), 60);
}

async function openSkill(state, id, done) {
  const { skill, usage } = await api("GET", `/skills/${id}`);
  const bodyEl = h("textarea", { class: "textarea", style: { minHeight: "220px" } }, skill.body || "");
  const desc = h("input", { class: "input", value: skill.description || "" });

  const usageEl = h("div", { style: { marginTop: "14px" } });
  if (usage.length) {
    usageEl.append(h("h3", { class: "section-title" }, `Recent usage (${usage.length})`));
    for (const u of usage.slice(0, 8)) {
      usageEl.append(h("div", { class: "ev" },
        h("span", { class: "when" }, timeAgo(u.started_at)),
        h("div", { class: "what" },
          h("b", {}, u.model || "agent"), " · ", u.title, " ",
          h("span", { class: `pill ${u.status === "passed" ? "green" : "amber"}` }, u.status)),
      ));
    }
  } else {
    usageEl.append(h("div", { class: "muted tiny" }, "Not used by any run yet."));
  }

  const form = h("div", {},
    h("div", { class: "muted tiny mono", style: { marginBottom: "12px" } },
      `${skill.name}@${skill.version} · ${skill.status}${skill.project_key ? " · " + skill.project_key : " · global"}`),
    h("label", { class: "field" }, h("span", {}, "Description"), desc),
    h("label", { class: "field" }, h("span", {}, "Instructions"), bodyEl),
    usageEl,
  );

  const m = modal("Skill", form, [
    { label: "Close", onClick: () => m.close() },
    {
      label: "Save", kind: "primary", onClick: async () => {
        try {
          await api("PATCH", `/skills/${id}`, { description: desc.value, body: bodyEl.value });
          m.close(); toast("Saved"); done();
        } catch (err) { toast(err.message, "err"); }
      },
    },
  ]);
}
