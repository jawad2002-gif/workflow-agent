-- Step 10: real email sending and email notifications.

ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_email BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE email_outbox ADD COLUMN IF NOT EXISTS provider TEXT;
ALTER TABLE email_outbox ADD COLUMN IF NOT EXISTS provider_id TEXT;

-- One row per notification email. The unique index stops the same person being told twice about the same thing.
CREATE TABLE IF NOT EXISTS notification_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID REFERENCES users(id) ON DELETE CASCADE,
  to_email    TEXT NOT NULL,
  kind        TEXT NOT NULL,
  entity_id   UUID,
  subject     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'simulated', 'failed')),
  provider    TEXT,
  provider_id TEXT,
  error       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_once ON notification_log(kind, entity_id, user_id) WHERE entity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notification_created ON notification_log(created_at DESC);