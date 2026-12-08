-- Step 9: inventory, tasks and external integrations.

CREATE TABLE IF NOT EXISTS products (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku           TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  stock         INT  NOT NULL DEFAULT 0 CHECK (stock >= 0),
  reorder_level INT  NOT NULL DEFAULT 10 CHECK (reorder_level >= 0),
  price         NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO products (sku, name, stock, reorder_level, price) VALUES
  ('KB-100', 'Wireless keyboard', 42, 15, 39.90),
  ('MS-200', 'Ergonomic mouse', 8, 15, 24.50),
  ('MN-270', '27-inch monitor', 3, 5, 289.00),
  ('HD-310', 'USB-C docking station', 0, 5, 149.00),
  ('CB-020', 'HDMI cable 2m', 120, 40, 7.90),
  ('WC-440', 'HD webcam', 12, 10, 59.00)
ON CONFLICT (sku) DO NOTHING;

CREATE TABLE IF NOT EXISTS tasks (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       TEXT NOT NULL,
  details     TEXT,
  priority    TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  due_date    DATE,
  run_id      UUID REFERENCES agent_runs(id) ON DELETE SET NULL,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, created_at DESC);

-- An external API the agents may READ from (GET only). The key, if any, is stored under API keys.
CREATE TABLE IF NOT EXISTS integrations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL UNIQUE,
  base_url    TEXT NOT NULL,
  service     TEXT,
  header_name TEXT NOT NULL DEFAULT 'Authorization',
  enabled     BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);