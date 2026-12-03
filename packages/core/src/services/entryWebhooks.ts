import { pool } from '@plank-cms/db'

export const entryWebhookEvents = [
  'entry.created',
  'entry.updated',
  'entry.deleted',
  'entry.published',
  'entry.unpublished',
] as const

type EntryWebhookEvent = (typeof entryWebhookEvents)[number]

export async function queueEntryWebhook(
  db: Pick<typeof pool, 'query'>,
  event: EntryWebhookEvent,
  contentType: string,
  entryId: string,
): Promise<void> {
  await db.query('SELECT plank_queue_entry_webhooks($1, $2, ARRAY[$3]::text[])', [
    event,
    contentType,
    entryId,
  ])
}

export async function mutateEntryAndQueueWebhook(
  sql: string,
  params: unknown[],
  event: EntryWebhookEvent,
  contentType: string,
) {
  return pool.query(
    `WITH changed AS (${sql}), queued AS (
       SELECT plank_queue_entry_webhooks(
         $${params.length + 1}, $${params.length + 2}, ARRAY(SELECT id FROM changed)
       )
     )
     SELECT changed.* FROM changed CROSS JOIN queued`,
    [...params, event, contentType],
  )
}

interface Delivery {
  id: string
  webhook_id: string
  url: string
  event: EntryWebhookEvent
  content_type: string
  entry_id: string
  triggered_at: Date
  attempts: number
}

async function deliver(delivery: Delivery): Promise<void> {
  let status: number | undefined
  try {
    const response = await fetch(delivery.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: delivery.event,
        content_type: delivery.content_type,
        entry_id: delivery.entry_id,
        triggered_at: delivery.triggered_at,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    status = response.status
    void response.body?.cancel().catch(() => {})
  } catch {
    status = undefined
  }

  if (status !== undefined && status >= 200 && status < 300) {
    await pool.query(
      'DELETE FROM plank_entry_webhook_deliveries WHERE id = $1 AND attempts = $2',
      [delivery.id, delivery.attempts],
    )
    return
  }

  console.warn('[webhooks] Entry delivery will retry', {
    webhookId: delivery.webhook_id,
    event: delivery.event,
    entryId: delivery.entry_id,
    attempt: delivery.attempts,
    status,
  })

  const delay = delivery.attempts <= 6 ? 5 * 2 ** (delivery.attempts - 1) : 300
  await pool.query(
    `UPDATE plank_entry_webhook_deliveries
     SET next_attempt_at = NOW() + $3::integer * INTERVAL '1 second'
     WHERE id = $1 AND attempts = $2`,
    [delivery.id, delivery.attempts, delay],
  )
}

export async function deliverEntryWebhooks(): Promise<void> {
  const { rows } = await pool.query<Delivery>(`
    WITH due AS (
      SELECT d.id
      FROM plank_entry_webhook_deliveries AS d
      JOIN plank_webhooks AS webhook ON webhook.id = d.webhook_id
      WHERE d.next_attempt_at <= NOW()
        AND webhook.enabled
        AND d.event = ANY(webhook.events)
      ORDER BY d.next_attempt_at, d.id
      LIMIT 10 FOR UPDATE OF d SKIP LOCKED
    )
    UPDATE plank_entry_webhook_deliveries AS d
    SET attempts = d.attempts + 1, next_attempt_at = NOW() + INTERVAL '1 minute'
    FROM due, plank_webhooks AS webhook
    WHERE d.id = due.id AND webhook.id = d.webhook_id
    RETURNING d.*, webhook.url
  `)

  const results = await Promise.allSettled(rows.map(deliver))
  if (results.some((result) => result.status === 'rejected'))
    console.error('[webhooks] Could not record all entry delivery results')
}

export function startEntryWebhookDelivery(): () => void {
  let running = false
  async function check() {
    if (running) return
    running = true
    try {
      await deliverEntryWebhooks()
    } catch {
      console.error('[webhooks] Could not read pending entry deliveries')
    } finally {
      running = false
    }
  }

  const timer = setInterval(() => void check(), 5_000)
  timer.unref()
  void check()
  return () => clearInterval(timer)
}
