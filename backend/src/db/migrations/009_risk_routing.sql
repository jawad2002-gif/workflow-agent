-- Step 3: risk-based approval.
-- Each Risk Agent level has a rule: approve automatically, one reviewer, a manager, or several people.

-- New role: manager (between reviewer and admin). Managers approve high and critical actions.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'manager', 'reviewer', 'viewer'));

-- Demo manager account (password: Manager123!). Skipped if the email already exists.
INSERT INTO users (email, name, role, password_hash)
VALUES ('manager@example.com', 'Mona Manager', 'manager', '3d9c1e9ea92e77c1e1e545e6465cb7a7:c501f97c0f0e7635ab2ed2c754dc2c1b82d1a6ba7f1e39a0be189af372173377c997b4cc98e20b0d36c6f36d5ef64c07596b2fa0dfe101f402fd6911b373e6d9')
ON CONFLICT (email) DO NOTHING;

CREATE TABLE IF NOT EXISTS approval_policy (
  level             TEXT PRIMARY KEY CHECK (level IN ('low', 'medium', 'high', 'critical')),
  auto_approve      BOOLEAN NOT NULL DEFAULT false,
  approvals_needed  INT NOT NULL DEFAULT 1 CHECK (approvals_needed BETWEEN 1 AND 5),
  min_role          TEXT NOT NULL DEFAULT 'reviewer' CHECK (min_role IN ('reviewer', 'manager', 'admin')),
  needs_manager     BOOLEAN NOT NULL DEFAULT false,
  updated_by        TEXT,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO approval_policy (level, auto_approve, approvals_needed, min_role, needs_manager) VALUES
  ('low',      true,  1, 'reviewer', false),
  ('medium',   false, 1, 'reviewer', false),
  ('high',     false, 1, 'manager',  true),
  ('critical', false, 2, 'reviewer', true)
ON CONFLICT (level) DO NOTHING;

-- The rule in force when the approval was created (or last edited), so later rule changes do not move the goalposts.
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS policy JSONB;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS auto_approved BOOLEAN NOT NULL DEFAULT false;

-- One row per person who approved (multi-person approvals).
CREATE TABLE IF NOT EXISTS approval_votes (
  id           BIGSERIAL PRIMARY KEY,
  approval_id  UUID NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
  user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  user_email   TEXT NOT NULL,
  user_name    TEXT,
  role         TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (approval_id, user_email)
);
