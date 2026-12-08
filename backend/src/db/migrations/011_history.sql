-- Step 5: workflow history and audit trail.
-- Remember who started each run (it was only in the audit log before) and speed up audit searches.
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS started_by TEXT;

-- Fill in the runs that already exist, from the audit log.
UPDATE agent_runs r SET started_by = a.user_email
  FROM audit_log a
 WHERE r.started_by IS NULL AND a.action = 'run.created' AND a.entity_id = r.id::text;
UPDATE agent_runs r SET started_by = a.user_email
  FROM audit_log a
 WHERE r.started_by IS NULL AND a.action = 'workflow.run' AND a.details->>'runId' = r.id::text;

CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log (user_email);