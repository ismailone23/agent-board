import { api, h, clear, timeAgo } from "../lib.js";

export async function renderFeed(content, { state, navigate }) {
  clear(content);

  const { events } = await api("GET", "/activity?limit=120");
  let items = events ?? [];

  const topbar = h("div", { class: "topbar" },
    h("div", {},
      h("h1", {}, "Activity"),
      h("div", { class: "sub" }, "The live factory floor — everything that happens, as it happens")),
    h("div", { class: "grow" }),
    h("span", { class: "pill green" }, h("span", { class: "live-dot" }), "live"),
  );

  const feed = h("div", { class: "card feed" });
  const render = () => {
    clear(feed);
    if (!items.length) {
      feed.append(h("div", { class: "empty" }, "No activity yet."));
      return;
    }
    for (const e of items) feed.append(feedItem(e, navigate));
  };
  render();
  content.append(topbar, feed);

  const onEvent = (evt) => {
    if (!evt || evt.type === "hello") return;
    items = [evt, ...items].slice(0, 120);
    feed.prepend(feedItem(evt, navigate));
  };
  document.addEventListener("factory:event", onEvent);

  const observer = new MutationObserver(() => {
    if (!document.body.contains(feed)) {
      document.removeEventListener("factory:event", onEvent);
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

function feedItem(e, navigate) {
  const actorClass = e.actor_type === "agent" ? "agent" : e.actor_type === "user" ? "user" : "";
  const initial = (e.actor_name || e.actor_type || "?")[0].toUpperCase();
  const clickable = e.entity_type === "task" && e.entity_id;

  return h("div", {
    class: "feed-item",
    style: clickable ? { cursor: "pointer" } : {},
    onclick: clickable ? () => navigate("task", e.entity_id) : null,
  },
    h("div", { class: `avatar ${actorClass}` }, initial),
    h("div", { class: "f-main" },
      h("b", {}, e.actor_name || e.actor_type), " ", e.verb,
      e.entity_type === "task" && e.payload?.title
        ? [" ", h("span", { class: "muted" }, `"${e.payload.title}"`)]
        : null,
      e.payload?.tokens_in || e.payload?.cost_usd
        ? h("div", { class: "muted tiny" },
            e.payload.tokens_in ? `${e.payload.tokens_in} in / ${e.payload.tokens_out} out` : "",
            e.payload.cost_usd ? ` · $${Number(e.payload.cost_usd).toFixed(4)}` : "")
        : null,
    ),
    h("div", { class: "f-when" }, timeAgo(e.ts)),
  );
}
