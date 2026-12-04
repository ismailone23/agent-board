import { api, h, clear, toast } from "./lib.js";
import { renderBoard } from "./views/board.js";
import { renderTask } from "./views/task.js";
import { renderAgents } from "./views/agents.js";
import { renderFeed } from "./views/feed.js";
import { renderStats } from "./views/stats.js";
import { renderSkills } from "./views/skills.js";
import { renderProjects, renderProject } from "./views/projects.js";

const state = {
  user: null,
  view: "board",
  projects: [],
  stream: null,
  listeners: new Set(),
};

const root = document.getElementById("app");

/* ------------------------------------------------------------------ router */

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [view, ...rest] = raw.split("/");
  return { view: view || "board", arg: rest.join("/") || null };
}

function navigate(view, arg) {
  location.hash = `#/${view}${arg ? "/" + arg : ""}`;
}

window.addEventListener("hashchange", route);
window.addEventListener("DOMContentLoaded", boot);

/* -------------------------------------------------------------------- boot */

async function boot() {
  try {
    const { user } = await api("GET", "/auth/me");
    if (!user) { renderAuth(); return; }
    state.user = user;
  } catch {
    renderAuth();
    return;
  }
  await loadProjects();
  renderShell();
  connectStream();
  route();
}

async function loadProjects() {
  try {
    const { projects } = await api("GET", "/projects");
    state.projects = projects ?? [];
  } catch {
    state.projects = [];
  }
}

function connectStream() {
  state.stream?.close();
  const es = new EventSource("/api/stream");
  es.onmessage = (e) => {
    let evt;
    try { evt = JSON.parse(e.data); } catch { return; }
    if (evt.type === "hello") return;
    // Nudge the current view to refresh, and paginate the feed live.
    for (const fn of state.listeners) fn(evt);
    document.dispatchEvent(new CustomEvent("factory:event", { detail: evt }));
  };
  // EventSource reconnects on its own; avoid noisy console errors on unload.
  es.onerror = () => { if (es.readyState === EventSource.CLOSED) state.stream = null; };
  state.stream = es;
}

/* ------------------------------------------------------------------- auth */

function renderAuth(mode = "login") {
  const isLogin = mode === "login";
  const error = h("div", { class: "pill red", style: { display: "none", marginBottom: "12px" } });

  const email = h("input", { class: "input", type: "email", placeholder: "you@company.com", autocomplete: "email" });
  const name = h("input", { class: "input", placeholder: "Your name" });
  const password = h("input", { class: "input", type: "password", placeholder: "Password", autocomplete: isLogin ? "current-password" : "new-password" });

  const submit = h("button", { class: "btn primary", style: { width: "100%" }, type: "submit" }, isLogin ? "Sign in" : "Create account");

  const form = h("form", {},
    h("label", { class: "field" }, h("span", {}, "Email"), email),
    isLogin ? null : h("label", { class: "field" }, h("span", {}, "Name"), name),
    h("label", { class: "field" }, h("span", {}, "Password"), password),
    error, submit,
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    submit.disabled = true;
    error.style.display = "none";
    try {
      const path = isLogin ? "/auth/login" : "/auth/register";
      const body = isLogin
        ? { email: email.value, password: password.value }
        : { email: email.value, name: name.value, password: password.value };
      const { user } = await api("POST", path, body);
      state.user = user;
      await loadProjects();
      renderShell();
      connectStream();
      route();
      toast(isLogin ? `Welcome back, ${user.name}` : `Account created — welcome, ${user.name}`);
    } catch (err) {
      error.textContent = err.message;
      error.style.display = "inline-flex";
      submit.disabled = false;
    }
  });

  clear(root);
  root.append(
    h("div", { class: "auth-wrap" },
      h("div", { class: "card auth-card" },
        h("div", { class: "brand", style: { padding: "0 0 18px" } },
          h("span", { class: "dot" }), "Factory Board"),
        h("h1", {}, isLogin ? "Sign in" : "Create your account"),
        h("p", {}, isLogin
          ? "The shared control plane for your agents and team."
          : "The first account becomes the workspace admin."),
        form,
        h("div", { class: "auth-switch" },
          isLogin ? "No account yet? " : "Already have one? ",
          h("a", { onclick: () => renderAuth(isLogin ? "register" : "login") },
            isLogin ? "Create one" : "Sign in"),
        ),
      ),
    ),
  );
  setTimeout(() => email.focus(), 50);
}

/* ------------------------------------------------------------------ shell */

function renderShell() {
  const nav = [
    { key: "board", label: "Board", ico: "▦" },
    { key: "projects", label: "Projects", ico: "◱" },
    { key: "skills", label: "Skills", ico: "◆" },
    { key: "agents", label: "Agents", ico: "◈" },
    { key: "feed", label: "Activity", ico: "≋" },
    { key: "stats", label: "Stats", ico: "◔" },
  ];

  const content = h("main", { class: "main", id: "content" });

  const navBtns = nav.map((n) =>
    h("button", {
      class: `nav-btn ${state.view === n.key ? "active" : ""}`,
      "data-view": n.key,
      onclick: () => navigate(n.key),
    }, h("span", { class: "ico" }, n.ico), n.label),
  );

  const sidebar = h("aside", { class: "sidebar" },
    h("div", { class: "brand" }, h("span", { class: "dot" }), "Factory Board"),
    ...navBtns,
    h("div", { class: "spacer" }),
    h("div", { class: "who" },
      h("b", {}, state.user.name),
      state.user.role === "admin" ? "admin" : "member",
      " · ",
      h("a", {
        onclick: async () => {
          await api("POST", "/auth/logout");
          state.stream?.close();
          state.user = null;
          renderAuth();
        },
      }, "sign out"),
    ),
  );

  clear(root);
  root.append(h("div", { class: "app-shell" }, sidebar, content));
}

function setActiveNav(view) {
  document.querySelectorAll(".nav-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.view === view));
}

/* ------------------------------------------------------------------- route */

async function route() {
  if (!state.user) return;
  const { view, arg } = parseHash();
  state.view = view;
  setActiveNav(view);
  const content = document.getElementById("content");
  if (!content) return;

  try {
    if (view === "board") {
      await renderBoard(content, { state, navigate, reloadProjects: loadProjects });
    } else if (view === "task" && arg) {
      await renderTask(content, { state, navigate, id: arg });
    } else if (view === "agents") {
      await renderAgents(content, { state, navigate });
    } else if (view === "skills") {
      await renderSkills(content, { state, navigate });
    } else if (view === "projects") {
      await renderProjects(content, { state, navigate, reloadProjects: loadProjects });
    } else if (view === "project" && arg) {
      state.projectId = arg;
      await renderProject(content, { state, navigate });
    } else if (view === "feed") {
      await renderFeed(content, { state, navigate });
    } else if (view === "stats") {
      await renderStats(content, { state, navigate });
    } else {
      navigate("board");
    }
  } catch (err) {
    if (err.status === 401) {
      state.stream?.close();
      state.user = null;
      renderAuth();
      return;
    }
    content.append(h("div", { class: "empty" }, `Failed to load: ${err.message}`));
  }
}

export { state, navigate, loadProjects, renderShell };
