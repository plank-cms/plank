CREATE TABLE plank_entry_webhook_deliveries (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  webhook_id TEXT NOT NULL REFERENCES plank_webhooks (id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  content_type TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX plank_entry_webhook_deliveries_due
  ON plank_entry_webhook_deliveries (next_attempt_at, id);

CREATE INDEX plank_entry_webhook_deliveries_webhook
  ON plank_entry_webhook_deliveries (webhook_id);

CREATE FUNCTION plank_queue_entry_webhooks(event TEXT, content_type TEXT, entry_ids TEXT[])
RETURNS VOID
LANGUAGE SQL
AS $$
  INSERT INTO plank_entry_webhook_deliveries (webhook_id, event, content_type, entry_id)
  SELECT webhook.id, $1, $2, entries.id
  FROM plank_webhooks AS webhook
  CROSS JOIN unnest($3) AS entries(id)
  WHERE webhook.enabled AND $1 = ANY(webhook.events);
$$;
