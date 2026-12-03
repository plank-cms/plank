#!/usr/bin/env node

/**
 * Scheduled entry publisher
 *
 * Connects directly to the database and publishes any entries whose
 * scheduled_for timestamp is in the past.
 *
 * Run from the project root: node scripts/publish-scheduled.js
 *
 * Required environment variables:
 *   PLANK_DATABASE_URL  PostgreSQL connection string (already required by the server)
 *
 * Recommended cron in Dokploy: every 5 minutes
 *   node scripts/publish-scheduled.js
 *   Cron: every five minutes
 */

import { createRequire } from "node:module";

const require = createRequire(new URL("../packages/cli/package.json", import.meta.url));
const pg = require("pg");

const pool = new pg.Pool({ connectionString: process.env.PLANK_DATABASE_URL });

const SNAPSHOT_EXCLUDED = ["'id'", "'status'", "'published_data'", "'published_at'", "'scheduled_for'", "'created_at'", "'updated_at'"];
const snapshotExpr = SNAPSHOT_EXCLUDED.reduce((expr, col) => `${expr} - ${col}`, "to_jsonb(entry)");

async function main() {
  const now = new Date().toISOString();
  console.log(`[publish-scheduled] Running at ${now}`);

  const { rows: cts } = await pool.query(
    "SELECT slug, table_name FROM plank_content_types"
  );

  const published = [];

  for (const { slug, table_name } of cts) {
    const table = pg.escapeIdentifier(table_name);
    const { rows } = await pool.query(
      `WITH published AS (
        UPDATE ${table} AS entry SET
          status = 'published',
          published_data = ${snapshotExpr},
          published_at = NOW(),
          scheduled_for = NULL,
          updated_at = NOW()
        WHERE entry.status = 'scheduled' AND entry.scheduled_for <= NOW()
        RETURNING entry.id
      ), queued AS (
        SELECT plank_queue_entry_webhooks('entry.published', $1, ARRAY(SELECT id FROM published))
      )
      SELECT published.id FROM published CROSS JOIN queued`,
      [slug]
    );
    for (const { id } of rows) published.push({ slug, id });
  }

  if (published.length === 0) {
    console.log("[publish-scheduled] No entries ready to publish.");
    return;
  }

  console.log(`[publish-scheduled] ${published.length} entry(s) published:`);
  for (const { slug, id } of published) {
    console.log(`  ✓ ${slug} — ${id}`);
  }
}

main()
  .catch((err) => {
    console.error("[publish-scheduled] Fatal error:", err.message ?? err);
    process.exit(1);
  })
  .finally(() => pool.end());
