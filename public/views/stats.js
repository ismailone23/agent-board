import { api, h, clear, money, compact } from "../lib.js";

export async function renderStats(content, { state }) {
  clear(content);

  const s = await api("GET", "/stats");

  const topbar = h("div", { class: "topbar" },
    h("div", {},
      h("h1", {}, "Stats"),
      h("div", { class: "sub" }, "Throughput, quality, and cost across the factory")),
    h("div", { class: "grow" }),
    h("span", { class: "pill green dot" }, "live"));

  const taskRow = h("div", { class: "hero" },
    hero("Tasks", s.tasks.total, `${s.tasks.done} done`, ""),
    hero("Queued", s.tasks.queued, "ready for agents", ""),
    hero("In flight", s.tasks.in_flight, "claimed / running", ""),
    hero("Awaiting review", s.tasks.awaiting_review, "needs a human", s.tasks.awaiting_review ? "warn" : ""),
    hero("Failed", s.tasks.failed, "needs attention", s.tasks.failed ? "bad" : ""),
    hero("Blocked", s.tasks.blocked, "waiting on something", s.tasks.blocked ? "warn" : ""),
  );

  const runRow = h("div", { class: "hero", style: { gridTemplateColumns: "repeat(4, minmax(0,1fr))" } },
    hero("Runs", s.runs.total, `${s.agents.active}/${s.agents.total} agents online`, ""),
    hero("Pass rate", `${s.runs.pass_rate}%`,
      `${s.runs.passed} passed · ${s.runs.failed} failed${s.runs.cancelled ? ` · ${s.runs.cancelled} cancelled` : ""}`,
      s.runs.pass_rate >= 80 ? "good" : s.runs.pass_rate >= 50 ? "warn" : "bad"),
    hero("Tokens", compact(s.runs.tokens), "in + out", ""),
    hero("Total spend", money(s.runs.cost_usd), "all runs", ""),
  );

  const passBar = h("div", { style: { height: "8px", background: "var(--panel-2)", borderRadius: "4px", overflow: "hidden" } },
    h("div", { style: { width: `${s.runs.pass_rate}%`, height: "100%", background: "var(--green)", borderRadius: "4px", transition: "width .4s" } }));

  const agentTable = h("table", { class: "table" },
    h("thead", {}, h("tr", {},
      h("th", {}, "Agent"), h("th", {}, "Runs"), h("th", {}, "Spend"), h("th", {}, "Share"))));
  const tb = h("tbody", {});
  const maxCost = Math.max(...s.byAgent.map((a) => Number(a.cost)), 0.01);
  for (const a of s.byAgent) {
    tb.append(h("tr", {},
      h("td", { style: { fontWeight: 600 } }, a.name),
      h("td", {}, a.runs),
      h("td", { class: "mono" }, money(a.cost)),
      h("td", { style: { width: "160px" } },
        h("div", { style: { height: "6px", background: "var(--panel-2)", borderRadius: "3px", overflow: "hidden" } },
          h("div", { style: { width: `${(Number(a.cost) / maxCost) * 100}%`, height: "100%", background: "var(--accent)" } }))),
    ));
  }
  agentTable.append(tb);

  const skillNote = s.agents.total
    ? null
    : h("div", { class: "alert info" },
        h("span", { class: "a-icon" }, "◇"),
        h("div", { class: "a-body" }, h("b", {}, "No agents registered yet"),
          "The board can queue work, but nothing will pick it up until an agent connects."));

  content.append(topbar);
  if (skillNote) content.append(skillNote);
  content.append(
    h("h3", { class: "section-title" }, "Work"),
    taskRow,
    h("h3", { class: "section-title" }, "Execution"),
    runRow,
    h("div", { class: "card", style: { marginBottom: "18px" } },
      h("div", { style: { display: "flex", justifyContent: "space-between", marginBottom: "9px" } },
        h("span", { class: "muted tiny" }, "Run pass rate"),
        h("span", { class: "tiny strong" }, `${s.runs.pass_rate}%`)),
      passBar),
    h("div", { class: "card flush" },
      h("div", { style: { padding: "16px 18px 4px" } },
        h("h3", { class: "section-title", style: { margin: 0 } }, "By agent")),
      s.byAgent.length ? agentTable : h("div", { class: "empty tiny" }, "No agent runs yet.")),
  );
}

function hero(label, value, foot, kind) {
  return h("div", { class: `hero-stat ${kind}` },
    h("div", { class: "label" }, label),
    h("div", { class: "value" }, value),
    h("div", { class: "foot" }, foot),
  );
}
