-- Step 6: roles, permissions and secure API keys.

-- Two new roles: designer (builds workflows) and operator (runs them). Neither can approve.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('admin', 'manager', 'designer', 'operator', 'reviewer', 'viewer'));

-- A switch to turn an account off without deleting its history.
ALTER TABLE users ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;

-- Demo accounts (passwords: Designer123! and Operator123!). Skipped if the email exists.
INSERT INTO users (email, name, role, password_hash) VALUES
  ('designer@example.com', 'Dina Designer', 'designer', '6595ed5d5b1a08ce565340fa0a5e6e3f:af275f9e647a85236e4e2067601e1cb38d0e86425f5bfafc1a9d59bb47ffaf3849419a1436a4256bf2310dcfa1b3fe4f7fd56985d6326591998496a491c5f8f9'),
  ('operator@example.com', 'Omar Operator', 'operator', 'a8be564893119d13a49f3b284548d85a:6978e1592f3fb035f2a332f5e2bec721b320d09cc8c7eb52000ee719a142afa138fd34caedc14788d214c73b884325e473256ab1e9179b5769b983a17127bbf4')
ON CONFLICT (email) DO NOTHING;

-- API keys for outside services. The key itself is stored encrypted; only the last 4 characters are readable.
CREATE TABLE IF NOT EXISTS api_keys (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  service     TEXT NOT NULL,
  key_enc     TEXT NOT NULL,
  last4       TEXT NOT NULL,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at  TIMESTAMPTZ
);