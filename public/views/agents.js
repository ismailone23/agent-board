import { api, h, clear, toast, modal, timeAgo, money } from "../lib.js";

export async function renderAgents(content, { state, navigate }) {
  clear(content);

  const { agents } = await api("GET", "/agents");

  const topbar = h("div", { class: "topbar" },
    h("div", {},
      h("h1", {}, "Agents"),
      h("div", { class: "sub" }, "Register agents, issue tokens, monitor usage")),
    h("div", { class: "grow" }),
    h("button", { class: "btn primary", onclick: () => openNewAgent(() => renderAgents(content, { state, navigate })) }, "+ Register agent"),
  );

  const card = h("div", { class: "card" });
  if (!agents.length) {
    card.append(h("div", { class: "empty" },
      "No agents yet. Register one and give it the token so it can claim work."));
  } else {
    const table = h("table", { class: "table" },
      h("thead", {}, h("tr", {},
        h("th", {}, "Agent"), h("th", {}, "Status"), h("th", {}, "Active tasks"),
        h("th", {}, "Runs"), h("th", {}, "Spend"), h("th", {}, "Last seen"), h("th", {}, ""))));
    const tbody = h("tbody", {});
    for (const a of agents) {
      const active = a.last_seen_at && Date.now() - new Date(a.last_seen_at).getTime() < 3600_000;
      tbody.append(h("tr", {},
        h("td", {},
          h("div", { style: { fontWeight: 600 } }, a.name),
          h("div", { class: "muted tiny mono" }, a.token_prefix + "…"),
        ),
        h("td", {}, a.enabled
          ? h("span", { class: `pill ${active ? "green" : ""}` }, active ? "online" : "offline")
          : h("span", { class: "pill red" }, "disabled")),
        h("td", {}, a.active_tasks),
        h("td", {}, a.run_count),
        h("td", { class: "mono" }, money(a.total_cost)),
        h("td", { class: "muted" }, a.last_seen_at ? timeAgo(a.last_seen_at) : "never"),
        h("td", { style: { textAlign: "right" } },
          h("button", {
            class: "btn sm",
            onclick: async () => {
              try {
                await api("PATCH", `/agents/${a.id}`, { enabled: !a.enabled });
                renderAgents(content, { state, navigate });
              } catch (err) { toast(err.message, "err"); }
            },
          }, a.enabled ? "Disable" : "Enable"),
          " ",
          h("button", {
            class: "btn sm danger",
            onclick: async () => {
              if (!confirm(`Revoke "${a.name}"? Its token stops working immediately.`)) return;
              try {
                await api("DELETE", `/agents/${a.id}`);
                toast("Agent revoked");
                renderAgents(content, { state, navigate });
              } catch (err) { toast(err.message, "err"); }
            },
          }, "Revoke"),
        ),
      ));
    }
    table.append(tbody);
    card.append(table);
  }

  content.append(topbar,
    card,
    h("div", { class: "card", style: { marginTop: "16px" } },
      h("h3", { class: "section-title" }, "Connecting an agent"),
      h("div", { class: "spec" },
`# 1. Register above, copy the token (shown once)
export FACTORY_URL=http://127.0.0.1:8787
export FACTORY_TOKEN=<token>

# 2. Poll for work
curl -H "Authorization: Bearer $FACTORY_TOKEN" \\
  "$FACTORY_URL/api/tasks/next"

# 3. Claim it, run, report
curl -X POST -H "Authorization: Bearer $FACTORY_TOKEN" \\
  "$FACTORY_URL/api/tasks/<id>/claim"
curl -X POST -H "Authorization: Bearer $FACTORY_TOKEN" -H "content-type: application/json" \\
  -d '{"task_id":"<id>","model":"claude-sonnet-4-5","harness":"claude-code"}' \\
  "$FACTORY_URL/api/agent/runs"`),
    ),
  );
}

function openNewAgent(done) {
  const name = h("input", { class: "input", placeholder: "e.g. claude-code-alice" });
  const form = h("div", {},
    h("label", { class: "field" }, h("span", {}, "Agent name"), name),
    h("p", { class: "muted tiny", style: { margin: 0 } },
      "Each agent gets its own bearer token. The raw token is shown once — store it safely."),
  );
  const m = modal("Register agent", form, [
    { label: "Cancel", onClick: () => m.close() },
    {
      label: "Register", kind: "primary", onClick: async () => {
        if (!name.value.trim()) { toast("Name is required", "err"); return; }
        try {
          const { token, agent } = await api("POST", "/agents", { name: name.value.trim() });
          m.close();
          showToken(agent.name, token, done);
        } catch (err) { toast(err.message, "err"); }
      },
    },
  ]);
  setTimeout(() => name.focus(), 60);
}

function showToken(name, token, done) {
  const box = h("div", { class: "token-box" }, token);
  const copy = h("button", {
    class: "btn sm",
    onclick: async () => {
      try { await navigator.clipboard.writeText(token); toast("Copied"); }
      catch { toast("Copy failed — select manually", "err"); }
    },
  }, "Copy");

  const body = h("div", {},
    h("p", { class: "muted tiny" },
      `Token for "${name}". Copy it now — it will not be shown again.`),
    box,
    h("div", { style: { display: "flex", gap: "8px" } }, copy),
  );
  const m = modal("Agent token", body, [
    { label: "Done", kind: "primary", onClick: () => { m.close(); done(); } },
  ]);
}
