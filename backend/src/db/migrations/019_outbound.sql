-- Step 14: agents may WRITE to an outside system, only where an admin allowed it and only after a person approved.
ALTER TABLE integrations ADD COLUMN IF NOT EXISTS allow_write BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS integration_deliveries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id  UUID REFERENCES integrations(id) ON DELETE SET NULL,
  integration     TEXT NOT NULL,
  run_id          UUID,
  approval_id     UUID,
  event           TEXT NOT NULL,
  path            TEXT NOT NULL,
  payload         JSONB NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  status          TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
  http_status     INT,
  attempts        INT NOT NULL DEFAULT 1,
  error           TEXT,
  response        TEXT,
  duration_ms     INT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_deliveries_created ON integration_deliveries(created_at DESC);