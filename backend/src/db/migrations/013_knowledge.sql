-- Step 8: knowledge base (documents split into searchable pieces) and long-term memory.
-- Each piece and each memory keeps a vector (a list of numbers describing its words) so the
-- agents can find the most relevant ones by meaning-like similarity.
CREATE TABLE IF NOT EXISTS knowledge_docs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  source      TEXT,
  format      TEXT NOT NULL DEFAULT 'text' CHECK (format IN ('text', 'csv')),
  char_count  INT NOT NULL,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id         BIGSERIAL PRIMARY KEY,
  doc_id     UUID NOT NULL REFERENCES knowledge_docs(id) ON DELETE CASCADE,
  idx        INT NOT NULL,
  text       TEXT NOT NULL,
  embedding  JSONB NOT NULL,
  UNIQUE (doc_id, idx)
);

CREATE TABLE IF NOT EXISTS memories (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        TEXT NOT NULL CHECK (kind IN ('note', 'run_summary')),
  text        TEXT NOT NULL CHECK (char_length(text) BETWEEN 1 AND 2000),
  embedding   JSONB NOT NULL,
  run_id      UUID REFERENCES agent_runs(id) ON DELETE SET NULL,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One summary per run (it is refreshed if the run is summarised again).
CREATE UNIQUE INDEX IF NOT EXISTS uq_memories_run_summary ON memories (run_id) WHERE kind = 'run_summary' AND run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_memories_created ON memories (created_at DESC);