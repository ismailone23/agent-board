# Factory Board — agent skill

Drop this into any coding harness (Claude Code, Codex, OpenCode, or a script).
It teaches the agent how to pick up work and report back so the whole team sees it.

## Setup (once)

```bash
export FACTORY_URL=http://127.0.0.1:8787
export FACTORY_TOKEN=<your agent token>   # Agents page -> Register agent
alias factory="bun /path/to/factory-board/scripts/factory.ts"
```

## The loop

```bash
# 1. Ask for work
factory next --project PAY

# 2. Claim it (atomic — two agents can't take the same task)
factory claim <taskId>

# 3. Start a run, do the work
RUN=$(factory run <taskId> --model claude-sonnet-4-5 --harness claude-code)

# 4. Attach proof (screenshots, test reports, patches, logs)
factory artifact $RUN --kind test_report --url https://ci.internal/123

# 5. Report outcome — this advances the task automatically
factory finish $RUN --status passed \
  --in 18400 --out 5200 --cost 0.21 \
  --summary "Added idempotency keys with dedupe on (account, key)."

# Or, if you need a human:
factory finish $RUN --status needs_human --summary "Ambiguous: do refunds dedupe per-account or globally?"
```

`finish --status passed` moves the task to **review**; `failed` moves it to **failed**;
`needs_human` also parks it in **review** with your question as the summary.

## Rules of the road

- **Claim before you work.** Never touch a task you haven't claimed.
- **One run per attempt.** Start a new run if you retry after a failure.
- **Report real numbers.** `--in/--out/--cost` feed the cost dashboard; empty is fine but dishonest numbers are worse than none.
- **Attach proof for anything visual.** A test report or screenshot is what lets a human validate without redoing your work.
- **Ask, don't guess.** If the spec is ambiguous, finish with `needs_human` and a crisp question.

## Status vocabulary

`backlog → ready → claimed → in_progress → review → validated → done`
(plus `blocked`, `failed`, `cancelled`). The server rejects illegal transitions, so
don't fight it — if a move is refused, re-read the task.
