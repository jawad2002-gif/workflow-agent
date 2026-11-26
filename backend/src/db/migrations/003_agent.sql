-- The agent conversation is stored so a paused run can resume after approval
ALTER TABLE agent_runs
  ADD COLUMN messages     JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN pending_turn JSONB,
  ADD COLUMN provider     TEXT;
