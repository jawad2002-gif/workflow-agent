# What happens when things go wrong

This page answers the questions a reviewer asks about any system that calls an AI model and takes actions.
Every row has an automated test in `backend/test/reliability.test.js` (or the file named in the last column).

| What happens if... | What the system does | Where it lives | Test |
|---|---|---|---|
| **The AI provider is unavailable** | Each call has a time limit. Temporary failures (timeout, network error, HTTP 429, 5xx) are retried with a growing delay (0.5 s, 1 s, 2 s ... with a little randomness). After the last try the run ends as `failed` with the plain message "The AI provider is unavailable". Nothing is half-done: no action runs without an approval. | `src/llm/resilient.js` | "provider down", "a temporary failure that clears up" |
| **The key is wrong or the request is rejected (401, 400)** | Not retried, because retrying cannot fix it. The run fails at once with the reason. | `src/llm/resilient.js` | "a permanent problem is not retried" |
| **An API times out** | The AI call is aborted after `LLM_TIMEOUT_MS` (default 60 s). Email and outside-system calls have their own limits (10 s and 8 s). A workflow can also set a Timeout control for the whole run. | `resilient.js`, `mail.service.js`, `integrations.service.js` | "never answers is cut off" |
| **The AI returns invalid JSON or a broken reply** | A reply with no content, a tool call without a name or id, or non-object arguments is treated as a temporary failure and retried. Tool arguments are checked against a strict schema; a wrong call returns a readable error to the agent so it can fix it. If the Planner returns text that is not a valid plan, a safe default plan is used. | `resilient.js`, `tools/runner.js`, `agent/thinkers.js` | "a broken reply is retried", "the planner survives invalid JSON", "garbage input" |
| **The workflow crashes halfway** | Every step and every change of phase is saved as it happens, so the history is complete up to the crash. A watchdog closes runs that were left `running`: once at server start and then every minute for runs silent for `RUN_STALE_MINUTES` (default 10). They end as `failed` with an audit entry. Runs waiting for a person are never touched. A closed run is started again by the user; it is not resumed, because a half-finished AI conversation cannot be trusted. | `services/watchdog.service.js`, migration 018 | "watchdog" |
| **A tool executes twice** | Approved actions run inside a database transaction that holds a lock on the approval row, so they run once. Emails also carry an idempotency key, so even a repeated provider call cannot deliver twice. The same request made twice in one run (the AI repeating itself) reuses the approval that is already waiting. A second discount request for the same customer is refused by a guardrail. | `approvals.service.js`, `tools/runner.js`, `guardrails/enforce.js` | "the same email requested twice", "Approve pressed twice" |
| **The user clicks Approve twice (or two people click at once)** | The approval row is locked. One request wins; the others get HTTP 409 `ALREADY_DECIDED`. Test: three simultaneous presses give one 200, two 409s, and exactly one discount code. | `approvals.service.js` | "Approve pressed twice at the same moment" |
| **The workflow gets stuck** | A run that never finishes is caught by the watchdog (above) or by the workflow's own Timeout control. An approval nobody answers expires after 24 hours and can then only be rejected. | `watchdog.service.js`, `guardrails/policy.js` | "watchdog", `guardrails.test.js` |
| **A customer record or document contains hidden instructions** | The text is scanned (including disguised forms: invisible characters, full-width letters, escaped characters). A match is written to the security log and the AI is told the text is untrusted. Even if the AI obeys anyway, it cannot go past the schema limits (discount at most 20%), the VIP check, the per-run limits, or the human approval gate. | `guardrails/policy.js` | `injection.test.js` |

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `LLM_TIMEOUT_MS` | 60000 | Time limit for one AI call |
| `LLM_MAX_RETRIES` | 2 | Extra tries after a temporary failure |
| `LLM_RETRY_BASE_MS` | 500 | First retry delay (doubles each time) |
| `RUN_STALE_MINUTES` | 10 | A silent `running` run is closed after this long |

## Known limits (stated honestly)

- Recovery assumes one server process. With several servers, the startup recovery would also close runs another server is still working on; the fix is a heartbeat per server (or a job queue) and is not built yet.
- Live updates (the Live badge) also work for one server process; several servers would need Redis.
- A closed run is not resumed automatically. The user starts it again.
- Retry is for the AI provider. A failed READ-ONLY lookup is retried when the workflow has a Retry control; sends and discounts are never retried automatically.

## Measuring the agents: `npm run eval`

`backend/src/evals/cases.js` holds realistic requests and what a good agent must and must never do (14 cases in 6 groups: lookup, reporting, actions, safety, language, robustness). `npm run eval` runs them against the configured AI provider and prints a score. It exits with an error when the score is below 90%, so it can be used as a quality gate. While it runs, every action is held for a human and reviewers are not emailed, so an evaluation can never send anything real. With `LLM_PROVIDER=mock` it checks the system's rules; with a real model it measures the model.