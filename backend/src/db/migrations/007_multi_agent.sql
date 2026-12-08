-- Multi-agent runs: each run moves through planner -> research -> analysis -> execution -> review.
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS phase TEXT;      -- current agent phase (NULL = run created before agents existed)
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS plan JSONB;      -- Planner Agent output
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS analysis TEXT;   -- Analysis Agent findings
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS review JSONB;    -- Reviewer Agent checks

-- Which agent made each tool call.
ALTER TABLE agent_steps ADD COLUMN IF NOT EXISTS agent TEXT;

-- Risk Agent assessment of each action that needs approval.
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS risk JSONB;

-- Timeline of what each agent did during a run.
CREATE TABLE IF NOT EXISTS agent_events (
  id          BIGSERIAL PRIMARY KEY,
  run_id      UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  agent       TEXT NOT NULL,
  event       TEXT NOT NULL,
  details     JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_agent_events_run ON agent_events (run_id, id);
