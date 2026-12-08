-- Step 13: reliability. Remember when a run last did anything, so a run that was left half-way
-- (server crash, restart) can be found and closed instead of staying "running" for ever.
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
UPDATE agent_runs SET updated_at = COALESCE(finished_at, created_at);

CREATE OR REPLACE FUNCTION touch_agent_run() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS agent_runs_touch ON agent_runs;
CREATE TRIGGER agent_runs_touch BEFORE UPDATE ON agent_runs
  FOR EACH ROW EXECUTE FUNCTION touch_agent_run();

CREATE INDEX IF NOT EXISTS idx_runs_running ON agent_runs(updated_at) WHERE status = 'running';