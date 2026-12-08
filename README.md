# Workflow Agent

An autonomous multi-step workflow agent with a **human-in-the-loop approval gate**.
You give the agent a task in plain language. It reads your data on its own, but any
sensitive action (sending an email, issuing a discount) pauses and waits for a human
to approve it. Every step is traced to the millisecond.

Available in **English and Arabic** (full RTL support).

## Architecture

```mermaid
flowchart LR
  UI[React + Vite UI] -->|/api| API[Express API]
  API --> AGENT[Agent loop]
  AGENT --> LLM{LLM provider}
  LLM -->|default| MOCK[Mock LLM]
  LLM -->|optional| CLAUDE[Claude API]
  AGENT --> RUNNER[Tool runner]
  RUNNER -->|safe tools| DB[(PostgreSQL)]
  RUNNER -->|sensitive tools| GATE[Approval gate]
  GATE -->|pending approval| DB
  UI -->|approve / reject| API
  API -->|resume run| AGENT
  RUNNER -->|trace + timing| DB
```

### How a run works

1. `POST /api/agent/runs` creates a run and returns `202` immediately.
2. The agent loop asks the LLM what to do and calls tools (max 12 turns).
3. Safe tools (read orders, check payment, draft email) run immediately.
4. Sensitive tools (`send_email`, `issue_discount`) create an **approval** and the
   run pauses as `awaiting_approval`. Its state is stored in PostgreSQL, so it
   survives restarts.
5. A human approves or rejects. When the last pending approval is decided, the run
   resumes automatically. A rejection is fed back to the agent.
6. Every tool call is recorded in `agent_steps` with offset and duration.

## Tech stack

- **Backend:** Node.js 22, Express, Zod, pino, pg
- **Database:** PostgreSQL 16 (Docker, persistent volume)
- **Frontend:** React + Vite, plain CSS, i18n (EN/AR)
- **LLM:** Mock provider by default, Claude API optional

## Quick start (Windows / macOS / Linux)

Requirements: Node.js 22+, Docker Desktop.

```bash
npm install
npm --prefix backend install
npm --prefix frontend install
npm run dev
```

`npm run dev` starts PostgreSQL, runs migrations, seeds data, then starts the API
(http://localhost:4000) and the web app (http://localhost:5173).

## Run everything with Docker

One command starts the database, the API and the web app. Requirements: Docker Desktop only (no Node.js needed).

```powershell
# 1. Create your settings file with a random secret (PowerShell)
$s = -join ((48..57)+(65..90)+(97..122) | Get-Random -Count 48 | ForEach-Object {[char]$_})
(Get-Content .env.example) -replace '^JWT_SECRET=.*', "JWT_SECRET=$s" | Set-Content .env -Encoding ascii

# 2. Build and start (the first build takes a few minutes)
docker compose up --build
```

Open **http://localhost:8080** and sign in with a demo user, for example `admin@example.com` / `Admin123!`.

- If `npm run dev` is running, stop it first (the database container is shared).
- To use a clean database: `docker compose down -v` (this deletes the data).
- `SEED_DEMO=true` (the default) loads demo data and four demo users with well-known passwords. Set `SEED_DEMO=false` and create your own users for anything real.
- Real Claude and real email: set `LLM_PROVIDER=anthropic` with `ANTHROPIC_API_KEY`, and `EMAIL_PROVIDER=resend` with `EMAIL_FROM` and `RESEND_API_KEY`, in the `.env` file. Never upload that file anywhere.
- Logs: `docker compose logs -f api`. Stop: `docker compose down`.

How it fits together: the **web** container (nginx) serves the built app and passes `/api` to the **api** container, which waits for the **db** container to be healthy, applies the migrations, and starts. The API port is not published to your computer, so the web container is the only way in.

### Use the real Claude API

Edit `backend/.env`:

```
LLM_PROVIDER=anthropic
ANTHROPIC_API_KEY=your-key-here
```

## Useful commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Database + API + web app |
| `npm run db:reset` | Wipe and rebuild the database |
| `npm --prefix backend test` | Run API tests (API must be running) |

## Key endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Health check |
| GET | `/api/orders/delayed?hours=48` | Delayed orders |
| POST | `/api/agent/runs` | Start an agent run |
| GET | `/api/agent/runs/:id/trace` | Execution trace with timing |
| GET | `/api/approvals?status=pending` | Pending approvals |
| POST | `/api/approvals/:id/approve` | Approve an action |
| POST | `/api/approvals/:id/reject` | Reject an action |
| GET | `/api/stats/tools` | Per-tool avg / p95 / max |