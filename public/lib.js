// Minimal DOM + API helpers. No framework, no build step.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "html") el.innerHTML = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export async function api(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const err = new Error(data?.error || `request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

let toastTimer;
export function toast(message, kind = "") {
  document.querySelector(".toast")?.remove();
  const el = h("div", { class: `toast ${kind}` }, message);
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 3200);
}

export function timeAgo(iso) {
  const then = new Date(iso).getTime();
  const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (secs < 45) return "just now";
  if (secs < 90) return "1m ago";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function money(n) {
  const v = Number(n || 0);
  return v < 0.01 && v > 0 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`;
}

export function compact(n) {
  const v = Number(n || 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  return String(v);
}

export function modal(title, content, actions = []) {
  const backdrop = h("div", { class: "modal-backdrop" });
  const box = h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": title },
    h("h2", {}, title), content);
  if (actions.length) {
    box.append(h("div", { class: "modal-actions" },
      actions.map((a) => h("button", { class: `btn ${a.kind || ""}`, onclick: a.onClick }, a.label)),
    ));
  }
  backdrop.append(box);

  const onKey = (e) => {
    if (e.key === "Escape") close();
    if (e.key === "Tab") {
      // Keep focus inside the dialog while it is open.
      const f = box.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  function close() {
    document.removeEventListener("keydown", onKey);
    backdrop.remove();
  }

  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  document.addEventListener("keydown", onKey);
  document.body.append(backdrop);
  // Focus the first control so keyboard users land inside the dialog.
  requestAnimationFrame(() => {
    const el = box.querySelector("input, textarea, select, button");
    el?.focus();
  });
  return { close, box, backdrop };
}

/**
 * Destructive confirmation. Returns true only when the person confirms.
 * Wording follows the action: say exactly what will be lost.
 */
export function confirmDialog({ title, body, confirmLabel = "Delete", cancelLabel = "Keep it" }) {
  return new Promise((resolve) => {
    let answered = false;
    const m = modal(title, h("p", { class: "confirm-body" }, body), [
      { label: cancelLabel, onClick: () => { answered = true; m.close(); resolve(false); } },
      {
        label: confirmLabel,
        kind: "danger",
        onClick: () => { answered = true; m.close(); resolve(true); },
      },
    ]);
    // Closing by Escape or backdrop counts as cancel.
    const prev = m.close;
    m.close = () => { prev(); if (!answered) resolve(false); };
    const esc = (e) => { if (e.key === "Escape") { document.removeEventListener("keydown", esc); } };
    document.addEventListener("keydown", esc);
    requestAnimationFrame(() => m.box.querySelector(".btn.danger")?.focus());
  });
}

export const STATUS_COLUMNS = [
  { key: "backlog", label: "Backlog" },
  { key: "ready", label: "Ready" },
  { key: "claimed", label: "Claimed" },
  { key: "in_progress", label: "In Progress" },
  { key: "review", label: "Review" },
  { key: "validated", label: "Validated" },
  { key: "done", label: "Done" },
  { key: "blocked", label: "Blocked" },
  { key: "failed", label: "Failed" },
];

export const STATUS_PILL = {
  backlog: "", ready: "blue", claimed: "purple", in_progress: "purple",
  review: "amber", validated: "green", done: "green", blocked: "red",
  failed: "red", cancelled: "",
};

export function pill(text, kind = "") {
  return h("span", { class: `pill ${kind}` }, text);
}

export function initials(name) {
  return (name || "?")
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}
