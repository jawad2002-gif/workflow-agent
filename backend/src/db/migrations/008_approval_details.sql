-- Step 2: Approval Center details.
-- Assign an approval to a person, record human edits, and keep a discussion thread
-- (comments, questions to the agents and their answers, edits, assignments).
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS assigned_by TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS edited_by TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS original JSONB;

CREATE INDEX IF NOT EXISTS idx_approvals_assigned ON approvals (assigned_to) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS approval_notes (
  id           BIGSERIAL PRIMARY KEY,
  approval_id  UUID NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('comment', 'question', 'answer', 'edit', 'assignment')),
  author       TEXT NOT NULL,
  body         TEXT NOT NULL DEFAULT '',
  details      JSONB NOT NULL DEFAULT '{}',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_approval_notes ON approval_notes (approval_id, id);
