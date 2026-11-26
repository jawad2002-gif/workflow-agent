-- Email outbox: drafts created by the agent, marked "sent" only after human approval
CREATE TABLE email_outbox (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id       UUID REFERENCES agent_runs(id) ON DELETE SET NULL,
  customer_id  UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  order_id     UUID REFERENCES orders(id) ON DELETE SET NULL,
  to_email     TEXT NOT NULL,
  subject      TEXT NOT NULL,
  body         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at      TIMESTAMPTZ
);
CREATE INDEX idx_email_customer ON email_outbox(customer_id);

-- Discount codes issued by the agent (only after human approval)
CREATE TABLE discount_codes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id       UUID REFERENCES agent_runs(id) ON DELETE SET NULL,
  customer_id  UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  code         TEXT NOT NULL UNIQUE,
  percent      INT NOT NULL CHECK (percent BETWEEN 1 AND 100),
  reason       TEXT NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_discount_customer ON discount_codes(customer_id);
