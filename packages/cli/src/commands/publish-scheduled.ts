import { config } from 'dotenv'
import { resolve } from 'node:path'
import pg from 'pg'

const SNAPSHOT_EXCLUDED = ["'id'", "'status'", "'published_data'", "'published_at'", "'scheduled_for'", "'_scheduled_reviewer_id'", "'created_at'", "'updated_at'"]
const snapshotExpr = SNAPSHOT_EXCLUDED.reduce((expr, col) => `${expr} - ${col}`, 'to_jsonb(entry)')

export async function publishScheduled(): Promise<void> {
  config({ path: resolve(process.cwd(), '.env') })

  const connectionString = process.env.PLANK_DATABASE_URL
  if (!connectionString) {
    console.error('[publish-scheduled] PLANK_DATABASE_URL is not set')
    process.exit(1)
  }

  const pool = new pg.Pool({ connectionString })

  try {
    console.log(`[publish-scheduled] Running at ${new Date().toISOString()}`)

    const { rows: cts } = await pool.query<{ slug: string; table_name: string }>(
      'SELECT slug, table_name FROM plank_content_types'
    )

    const published: { slug: string; id: string }[] = []

    for (const { slug, table_name } of cts) {
      const table = pg.escapeIdentifier(table_name)
      const { rows } = await pool.query<{ id: string }>(
        `WITH published AS (
          UPDATE ${table} AS entry SET
            status = 'published',
            published_data = ${snapshotExpr},
            published_at = COALESCE(entry.published_at, NOW()),
            scheduled_for = NULL,
            updated_at = NOW()
          WHERE entry.status = 'scheduled' AND entry.scheduled_for <= NOW()
          RETURNING entry.id
        ), queued AS (
          SELECT plank_queue_entry_webhooks('entry.published', $1, ARRAY(SELECT id FROM published))
        )
        SELECT published.id FROM published CROSS JOIN queued`,
        [slug],
      )
      for (const { id } of rows) published.push({ slug, id })
    }

    if (published.length === 0) {
      console.log('[publish-scheduled] No entries ready to publish.')
      return
    }

    console.log(`[publish-scheduled] ${published.length} entry(s) published:`)
    for (const { slug, id } of published) {
      console.log(`  ✓ ${slug} — ${id}`)
    }
  } finally {
    await pool.end()
  }
}
