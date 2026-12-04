#!/usr/bin/env bun
export {}; // module scope: top-level await + no global collisions
/**
 * factory — a tiny CLI any coding agent or script can use to work the board.
 *
 *   export FACTORY_URL=http://127.0.0.1:8787
 *   export FACTORY_TOKEN=<agent token from the Agents page>
 *
 *   factory next                       # show the next ready task
 *   factory claim <taskId>             # claim it
 *   factory run <taskId> --model X --harness Y
 *   factory finish <runId> --status passed --in 12000 --out 3400 --cost 0.18 --summary "..."
 *   factory artifact <runId> --kind test_report --url https://...
 *   factory comment <taskId> "note"
 *   factory move <taskId> <status>
 *   factory whoami
 *
 * Everything speaks JSON, so an agent can also just use curl.
 */
const BASE = (process.env.FACTORY_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const TOKEN = process.env.FACTORY_TOKEN;

type Cli = { positional: string[]; flags: Record<string, string> };

function parse(argv: string[]): Cli {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) { flags[key] = next; i++; }
      else flags[key] = "true";
    } else positional.push(a);
  }
  return { positional, flags };
}

function need(x: string | undefined, what: string): string {
  if (!x) { console.error(`missing ${what}`); usage(); process.exit(1); }
  return x;
}

async function call(method: string, path: string, body?: unknown) {
  if (!TOKEN) { console.error("FACTORY_TOKEN is not set"); process.exit(1); }
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    console.error(`\x1b[31m${res.status}\x1b[0m ${data?.error ?? text}`);
    process.exit(1);
  }
  return data;
}

function usage() {
  console.log(`factory — work the Factory Board from any agent

  factory next [--project KEY] [--label L]
  factory claim <taskId>
  factory run <taskId> [--model M] [--harness H] [--skills a@1.0.0,b@2.0.0]
  factory finish <runId> --status passed|failed|needs_human|cancelled [--in N] [--out N] [--cost USD] [--summary S] [--log URL]
  factory artifact <runId> --url URL [--kind log|screenshot|patch|test_report|coverage|other] [--meta JSON]
  factory comment <taskId> <text>
  factory move <taskId> <status>
  factory task <taskId>
  factory skills
  factory skill <skillId>
  factory whoami

env: FACTORY_URL (default http://127.0.0.1:8787), FACTORY_TOKEN (required)`);
}

const { positional, flags } = parse(process.argv.slice(2));
const [cmd, arg1, arg2] = positional;

switch (cmd) {
  case "whoami": {
    console.log(JSON.stringify(await call("GET", "/agent/whoami"), null, 2));
    break;
  }
  case "next": {
    const qs = new URLSearchParams();
    if (flags.project) qs.set("project", flags.project);
    if (flags.label) qs.set("label", flags.label);
    const { task, context } = await call("GET", `/tasks/next?${qs}`);
    if (!task) { console.log("No ready tasks."); break; }

    if (context?.mission) {
      console.log(`\n\x1b[1m${context.key} — ${context.name}\x1b[0m`);
      console.log(`\x1b[2mmission:\x1b[0m ${context.mission}`);
      if (context.out_of_scope?.length) {
        console.log(`\x1b[33mout of scope (do not build):\x1b[0m`);
        for (const item of context.out_of_scope) console.log(`  ✕ ${item}`);
      }
      const docs = Object.entries(context.docs ?? {}).filter(([, v]) => String(v ?? "").trim());
      if (docs.length) {
        console.log(`\x1b[2mcontext docs:\x1b[0m`);
        for (const [k, v] of docs) console.log(`  ${k}: ${String(v).slice(0, 200)}`);
      }
      console.log("");
    }

    console.log(`${task.id}  [P${task.priority}] ${task.project_key}  ${task.title}`);
    if (task.spec) console.log(`\n${task.spec}`);
    break;
  }
  case "claim": {
    const { task } = await call("POST", `/tasks/${need(arg1, "taskId")}/claim`);
    console.log(`claimed ${task.id}: ${task.title}`);
    break;
  }
  case "run": {
    const skills = flags.skills ? String(flags.skills).split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    const { run, skills: used } = await call("POST", "/agent/runs", {
      task_id: need(arg1, "taskId"),
      model: flags.model ?? null,
      harness: flags.harness ?? null,
      skills,
    });
    console.log(run.id);
    if (used?.length) console.error(`skills: ${used.join(", ")}`);
    break;
  }
  case "skills": {
    const { skills } = await call("GET", "/skills");
    for (const s of skills) {
      console.log(`${s.name}@${s.version}  ${s.status.padEnd(10)} ${s.project_key ?? "global"}`);
    }
    if (!skills.length) console.log("No skills registered.");
    break;
  }
  case "skill": {
    const { skill } = await call("GET", `/skills/${need(arg1, "skillId")}`);
    console.log(`# ${skill.name}@${skill.version} (${skill.status})\n`);
    console.log(skill.body || "(no instructions)");
    break;
  }
  case "finish": {
    const { run } = await call("POST", `/agent/runs/${need(arg1, "runId")}/finish`, {
      status: need(flags.status, "--status"),
      tokens_in: Number(flags.in ?? 0),
      tokens_out: Number(flags.out ?? 0),
      cost_usd: Number(flags.cost ?? 0),
      summary: flags.summary ?? null,
      log_url: flags.log ?? null,
    });
    console.log(`run ${run.status}: ${run.task_id}`);
    break;
  }
  case "artifact": {
    let meta = {};
    if (flags.meta) { try { meta = JSON.parse(flags.meta); } catch { console.error("--meta must be JSON"); process.exit(1); } }
    const { artifact } = await call("POST", `/agent/runs/${need(arg1, "runId")}/artifacts`, {
      kind: flags.kind ?? "log",
      url: need(flags.url, "--url"),
      meta,
    });
    console.log(`attached ${artifact.kind} ${artifact.id}`);
    break;
  }
  case "comment": {
    const { comment } = await call("POST", `/tasks/${need(arg1, "taskId")}/agent/comments`, {
      body: need(arg2, "comment text"),
    });
    console.log(`comment ${comment.id}`);
    break;
  }
  case "move": {
    const { task } = await call("PATCH", `/tasks/${need(arg1, "taskId")}/agent`, {
      status: need(arg2, "status"),
    });
    console.log(`${task.id} -> ${task.status}`);
    break;
  }
  case "task": {
    console.log(JSON.stringify(await call("GET", `/tasks/${need(arg1, "taskId")}`), null, 2));
    break;
  }
  default:
    usage();
    process.exit(cmd ? 1 : 0);
}
