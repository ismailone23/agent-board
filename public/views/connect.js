import { api, h, clear, toast, modal } from "../lib.js";

/**
 * One place that answers "how do I plug something into this board?".
 * Every snippet is copy-pasteable, and the whole thing is available to agents
 * as machine-readable JSON at /api/meta.
 */
export async function renderConnect(content, { state, navigate }) {
  clear(content);

  const { agents } = await api("GET", "/agents");
  const origin = location.origin;

  const topbar = h("div", { class: "topbar" },
    h("div", {},
      h("h1", {}, "Connect"),
      h("div", { class: "sub" }, "Wire an agent, a script, or your CI into the board")),
    h("div", { class: "grow" }),
    h("button", { class: "btn primary", onclick: () => openToken(state, () => renderConnect(content, { state, navigate })) }, "+ New agent token"),
  );

  /* ---------------------------------------------------------- token picker */
  const tokenCard = h("div", { class: "card", style: { marginBottom: "18px" } },
    h("h3", { class: "section-title" }, "1 · Your agent identity"),
  );
  if (!agents.length) {
    tokenCard.append(
      h("div", { class: "alert warn" },
        h("span", { class: "a-icon" }, "⚠"),
        h("div", { class: "a-body" },
          h("b", {}, "No agents yet"),
          "Register one to get a token. Each agent gets its own identity, so you can see who did what.")),
      h("button", { class: "btn primary", onclick: () => openToken(state, () => renderConnect(content, { state, navigate })) }, "Register your first agent"),
    );
  } else {
    const active = agents.filter((a) => a.enabled);
    tokenCard.append(h("div", { class: "muted small", style: { marginBottom: "12px" } },
      `${active.length} active agent(s). Tokens are shown once at creation; if one is lost, revoke it and make a new one.`));
    for (const a of active.slice(0, 4)) {
      tokenCard.append(h("div", { class: "ev" },
        h("div", { class: "what" },
          h("b", {}, a.name), " ",
          h("span", { class: "muted tiny mono" }, a.token_prefix + "…")),
        h("span", { class: "pill green" }, "active"),
      ));
    }
  }

  /* ------------------------------------------------------------- step 2 */
  const envBlock = `export FACTORY_URL=${origin}
export FACTORY_TOKEN=<paste your token>`;

  const step2 = h("div", { class: "card", style: { marginBottom: "18px" } },
    h("h3", { class: "section-title" }, "2 · Point an agent at it"),
    h("div", { class: "muted small", style: { marginBottom: "12px" } },
      "Two environment variables are all it takes. Any harness that can run a shell command can use the board."),
    copyBlock(envBlock),
  );

  /* ------------------------------------------------------------- step 3 */
  const cliBlock = `# ask for work (prints mission, non-goals, docs first)
bun scripts/factory.ts next

# claim it, run, report
bun scripts/factory.ts claim <taskId>
RUN=$(bun scripts/factory.ts run <taskId> --model claude-sonnet-4-5 --harness claude-code --skills implement@1.0.0)
bun scripts/factory.ts finish $RUN --status passed --summary "what you did"`;

  const step3 = h("div", { class: "card", style: { marginBottom: "18px" } },
    h("h3", { class: "section-title" }, "3 · Use the CLI"),
    h("div", { class: "muted small", style: { marginBottom: "12px" } },
      "In this repo, ",
      h("span", { class: "mono" }, "scripts/factory.ts"),
      " is the whole loop. Paste it into any agent and it can work."),
    copyBlock(cliBlock),
  );

  /* ------------------------------------------------------------- step 4 */
  const curlBlock = `# discover the workflow (no auth needed)
curl ${origin}/api/meta

# read the agent guide
curl ${origin}/skill.md

# fetch a complete prompt for one task (session auth)
curl -b cookie.txt ${origin}/api/tasks/<taskId>/prompt`;

  const step4 = h("div", { class: "card", style: { marginBottom: "18px" } },
    h("h3", { class: "section-title" }, "4 · For AI that starts from a URL"),
    h("div", { class: "muted small", style: { marginBottom: "12px" } },
      "Anything that can fetch a URL can learn this board's contract without a human explaining it."),
    copyBlock(curlBlock),
  );

  /* -------------------------------------------------------- paste to agent */
  const pasteBlock = `Read ${origin}/api/meta and ${origin}/skill.md, then work the Factory Board.
Use FACTORY_URL=${origin} and FACTORY_TOKEN from my environment.`;
  const step5 = h("div", { class: "card" },
    h("h3", { class: "section-title" }, "5 · Or just paste this to any agent"),
    copyBlock(pasteBlock),
  );

  content.append(topbar, tokenCard, step2, step3, step4, step5);
}

function copyBlock(text) {
  const el = h("pre", {
    class: "spec",
    style: { margin: 0, position: "relative", fontSize: "12px" },
  }, text);
  const btn = h("button", {
    class: "btn sm",
    style: { position: "absolute", top: "8px", right: "8px" },
    onclick: async (e) => {
      e.stopPropagation();
      try { await navigator.clipboard.writeText(text); toast("Copied"); }
      catch { toast("Copy failed — select manually", "err"); }
    },
  }, "Copy");
  const wrap = h("div", { style: { position: "relative" } }, el, btn);
  return wrap;
}

function openToken(state, done) {
  const name = h("input", { class: "input", placeholder: "e.g. claude-code-alice" });
  const form = h("div", {},
    h("label", { class: "field" },
      h("span", {}, "Agent name"),
      name,
      h("span", { class: "hint" }, "Name it after the person and harness, so the activity feed is readable.")),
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
  }, "Copy token");

  const env = h("pre", { class: "spec", style: { marginTop: "14px", fontSize: "12px" } },
    `export FACTORY_URL=${location.origin}\nexport FACTORY_TOKEN=${token}`);

  const body = h("div", {},
    h("div", { class: "alert info" },
      h("span", { class: "a-icon" }, "◇"),
      h("div", { class: "a-body" },
        h("b", {}, "This token is shown once"),
        "Copy it now. If you lose it, revoke the agent and make a new one.")),
    h("div", { class: "muted tiny", style: { marginBottom: "4px" } }, `Token for "${name}"`),
    box,
    copy,
    h("div", { class: "muted tiny", style: { marginTop: "16px", marginBottom: "4px" } }, "Ready-to-paste environment"),
    env,
  );
  const m = modal("Agent token", body, [
    { label: "Done", kind: "primary", onClick: () => { m.close(); done(); } },
  ]);
  m.box.classList.add("wide");
}
