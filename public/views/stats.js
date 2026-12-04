import { api, h, clear, money, compact } from "../lib.js";

export async function renderStats(content, { state }) {
  clear(content);

  const s = await api("GET", "/stats");

  const topbar = h("div", { class: "topbar" },
    h("div", {},
      h("h1", {}, "Stats"),
      h("div", { class: "sub" }, "Throughput, quality, and cost across the factory")));

  const taskStats = h("div", { class: "stat-grid" },
    stat("Tasks", s.tasks.total, `${s.tasks.done} done`),
    stat("Queued", s.tasks.queued, "ready for agents"),
    stat("In flight", s.tasks.in_flight, "claimed / running"),
    stat("Awaiting review", s.tasks.awaiting_review, "needs a human"),
    stat("Failed", s.tasks.failed, "needs attention"),
  );

  const runStats = h("div", { class: "stat-grid" },
    stat("Runs", s.runs.total, `${s.agents.active}/${s.agents.total} agents online`),
    stat("Pass rate", `${s.runs.pass_rate}%`,
      `${s.runs.passed} passed · ${s.runs.failed} failed${s.runs.cancelled ? ` · ${s.runs.cancelled} cancelled` : ""}`),
    stat("Tokens", compact(s.runs.tokens), "in + out"),
    stat("Total spend", money(s.runs.cost_usd), "all runs"),
  );

  const passBar = h("div", { class: "bar" },
    h("i", { style: { width: `${s.runs.pass_rate}%` } }));

  const agentTable = h("table", { class: "table" },
    h("thead", {}, h("tr", {}, h("th", {}, "Agent"), h("th", {}, "Runs"), h("th", {}, "Spend"))));
  const tb = h("tbody", {});
  for (const a of s.byAgent) {
    tb.append(h("tr", {},
      h("td", {}, a.name),
      h("td", {}, a.runs),
      h("td", { class: "mono" }, money(a.cost)),
    ));
  }
  agentTable.append(tb);

  content.append(topbar,
    h("h3", { class: "section-title" }, "Work"),
    taskStats,
    h("h3", { class: "section-title" }, "Execution"),
    runStats,
    h("div", { class: "card", style: { marginBottom: "18px" } },
      h("div", { class: "muted tiny" }, "Run pass rate"), passBar),
    h("div", { class: "card" },
      h("h3", { class: "section-title" }, "By agent"),
      s.byAgent.length ? agentTable : h("div", { class: "empty tiny" }, "No agent runs yet.")),
  );
}

function stat(key, value, sub) {
  return h("div", { class: "stat" },
    h("div", { class: "k" }, key),
    h("div", { class: "v" }, value, sub ? h("small", {}, " " + sub) : null),
  );
}
