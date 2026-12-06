import { api, h, clear, timeAgo, money, compact, STATUS_PILL, pill } from "../lib.js";

export async function renderHome(content, { state, navigate }) {
  clear(content);

  const d = await api("GET", "/dashboard");
  const t = d.tasks;
  const r = d.runs;

  const greeting = (() => {
    const hr = new Date().getHours();
    if (hr < 12) return "Good morning";
    if (hr < 18) return "Good afternoon";
    return "Good evening";
  })();

  /* ------------------------------------------------------------- hero row */
  const hero = h("div", { class: "hero" },
    heroStat("Needs a human", t.needs_review, "ready to review", t.needs_review > 0 ? "warn" : "", () => navigate("board")),
    heroStat("In flight", t.in_flight, "claimed / running", "", () => navigate("board")),
    heroStat("Queued for agents", t.ready, "ready to claim", "", () => navigate("board")),
    heroStat("Agents online", `${d.agents.online}/${d.agents.total}`, "last 30 min", d.agents.online ? "good" : ""),
    heroStat("Pass rate", `${r.pass_rate}%`, `${r.total} runs`, r.pass_rate >= 80 ? "good" : r.pass_rate >= 50 ? "warn" : "bad"),
    heroStat("Spend", money(r.cost_usd), compact(r.tokens) + " tokens", ""),
  );

  /* --------------------------------------------------------- attention band */
  const attention = h("div", {});
  if (t.failed > 0 || t.blocked > 0) {
    attention.append(alertCard("warn", "⚠",
      `${t.failed} failed, ${t.blocked} blocked`,
      "These need a decision before the factory can move.",
      () => navigate("board")));
  }
  if (d.skills.drift > 0) {
    attention.append(alertCard("warn", "⚠",
      `Skill drift: ${d.skills.drift_names.join(", ")}`,
      "More than one version is in use. Factories may disagree about the process.",
      () => navigate("skills")));
  }
  if (d.needsContext.length) {
    const names = d.needsContext.map((p) => p.key).join(", ");
    attention.append(alertCard("info", "◇",
      `${d.needsContext.length} project(s) missing context`,
      `${names} — agents work better with a mission and non-goals.`,
      () => navigate("projects")));
  }

  /* -------------------------------------------------------- in-flight list */
  const flight = h("div", { class: "card tight" },
    h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" } },
      h("h3", { class: "section-title", style: { margin: 0 } }, "Work in flight"),
      h("span", { class: "pill green dot" }, "live")),
  );
  if (!d.inFlight.length) {
    flight.append(h("div", { class: "empty" }, "Nothing in flight. Move a task to Ready and an agent will pick it up."));
  } else {
    for (const task of d.inFlight) {
      flight.append(h("div", {
        class: "ev",
        style: { cursor: "pointer" },
        onclick: () => navigate("task", task.id),
      },
        h("div", { class: "what" },
          h("div", { style: { display: "flex", gap: "7px", alignItems: "center", flexWrap: "wrap", marginBottom: "3px" } },
            h("span", { class: `pill ${STATUS_PILL[task.status] || ""}` }, task.status.replace("_", " ")),
            h("span", { class: "pill" }, task.project_key),
            task.agent_name ? h("span", { class: "pill purple" }, "◈ " + task.agent_name) : null,
          ),
          h("div", { style: { color: "var(--text)", fontSize: "13px" } }, task.title)),
        h("span", { class: "f-when muted tiny" }, timeAgo(task.updated_at)),
      ));
    }
  }

  /* -------------------------------------------------------- ready queue */
  const ready = h("div", { class: "card tight" },
    h("h3", { class: "section-title" }, "Ready queue"),
  );
  if (!d.ready.length) {
    ready.append(h("div", { class: "empty tiny" }, "Nothing ready."));
  } else {
    for (const task of d.ready) {
      ready.append(h("div", {
        class: "ev", style: { cursor: "pointer" }, onclick: () => navigate("task", task.id),
      },
        h("div", { class: "what" },
          h("div", { style: { display: "flex", gap: "7px", marginBottom: "3px" } },
            h("span", { class: `pill ${task.priority === 1 ? "red" : task.priority === 2 ? "amber" : ""}` }, `P${task.priority}`),
            h("span", { class: "pill" }, task.project_key)),
          task.title),
      ));
    }
  }

  /* -------------------------------------------------------- recent activity */
  const recent = h("div", { class: "card tight" },
    h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" } },
      h("h3", { class: "section-title", style: { margin: 0 } }, "Recent activity"),
      h("button", { class: "btn sm ghost", onclick: () => navigate("feed") }, "View all")),
  );
  if (!d.recent.length) recent.append(h("div", { class: "empty tiny" }, "No activity yet."));
  for (const e of d.recent.slice(0, 7)) {
    recent.append(h("div", {
      class: "ev",
      style: e.entity_type === "task" ? { cursor: "pointer" } : {},
      onclick: e.entity_type === "task" ? () => navigate("task", e.entity_id) : null,
    },
      h("span", { class: `avatar ${e.actor_type === "agent" ? "agent" : "user"}`, style: { width: "24px", height: "24px", fontSize: "11px" } },
        (e.actor_name || "?")[0].toUpperCase()),
      h("div", { class: "what", style: { fontSize: "12.5px" } },
        h("b", {}, e.actor_name || e.actor_type), " ", e.verb),
      h("span", { class: "when" }, timeAgo(e.ts)),
    ));
  }

  /* -------------------------------------------------------- quick start */
  const quick = h("div", { class: "card tight" },
    h("h3", { class: "section-title" }, "Get an agent working"),
    h("div", { class: "steps" },
      step(1, "Create or open a project", "Give it a mission and non-goals.", () => navigate("projects")),
      step(2, "Add a task with a spec", "Move it to Ready when it's clear enough.", () => navigate("board")),
      step(3, "Connect an agent", "Register one, copy its token.", () => navigate("connect")),
    ));

  /* ------------------------------------------------------- project health */
  const projectsCard = h("div", { class: "card tight" },
    h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" } },
      h("h3", { class: "section-title", style: { margin: 0 } }, "Projects"),
      h("button", { class: "btn sm ghost", onclick: () => navigate("projects") }, "Manage")),
  );
  if (!d.projectSummary?.length) {
    projectsCard.append(h("div", { class: "empty tiny" }, "No projects yet."));
  } else {
    for (const p of d.projectSummary) {
      const pct = p.task_count ? Math.round((p.done_count / p.task_count) * 100) : 0;
      const noMission = !p.mission?.trim();
      projectsCard.append(h("div", {
        class: "proj-row",
        onclick: () => navigate("project", p.id),
      },
        h("div", { class: "proj-main" },
          h("div", { class: "proj-head" },
            h("span", { class: "pill blue" }, p.key),
            h("span", { class: "proj-name" }, p.name),
            p.review_count > 0 ? h("span", { class: "pill amber" }, `${p.review_count} to review`) : null,
            noMission ? h("span", { class: "pill amber" }, "no mission") : null,
          ),
          h("div", { class: "proj-bar" },
            h("div", { class: "proj-fill", style: { width: `${pct}%` } })),
        ),
        h("div", { class: "proj-stat" },
          h("b", {}, `${p.done_count}/${p.task_count}`),
          h("span", {}, "done")),
        h("div", { class: "proj-stat" },
          h("b", {}, money(p.spend)),
          h("span", {}, "spend")),
      ));
    }
  }

  const left = h("div", {}, attention, flight, ready, projectsCard);
  const right = h("div", {}, quick, recent);

  content.append(
    h("div", { class: "topbar" },
      h("div", {},
        h("h1", {}, `${greeting}, ${state.user.name.split(" ")[0]}`),
        h("div", { class: "sub" }, "Here is what the factory is doing right now.")),
      h("div", { class: "grow" }),
      h("div", { class: "topbar-actions" },
        h("button", { class: "btn", onclick: () => navigate("connect") }, "◈ Connect agent"),
        h("button", { class: "btn primary", onclick: () => navigate("board") }, "Open board")),
    ),
    hero,
    h("div", { class: "dash-grid" }, left, right),
  );
}

function heroStat(label, value, foot, kind, onClick) {
  return h("div", {
    class: `hero-stat ${kind}`,
    style: onClick ? { cursor: "pointer" } : {},
    onclick: onClick,
  },
    h("div", { class: "label" }, label),
    h("div", { class: "value" }, value),
    h("div", { class: "foot" }, foot),
  );
}

function alertCard(kind, icon, title, body, onClick) {
  return h("div", { class: `alert ${kind}`, style: onClick ? { cursor: "pointer" } : {}, onclick: onClick },
    h("span", { class: "a-icon" }, icon),
    h("div", { class: "a-body" }, h("b", {}, title), body),
  );
}

function step(n, title, body, onClick) {
  return h("div", { class: "step", style: onClick ? { cursor: "pointer" } : {}, onclick: onClick },
    h("div", { class: "num" }, n),
    h("div", { class: "body" },
      h("div", { class: "title" }, title),
      h("div", { class: "muted tiny" }, body)),
  );
}
