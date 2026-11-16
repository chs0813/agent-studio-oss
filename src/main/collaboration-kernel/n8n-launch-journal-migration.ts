import type { CollaborationDatabase } from './collaboration-kernel-database'
import { z } from 'zod'

/** Called inside the kernel migration transaction. The old name has no write authority. */
export function migrateN8nLaunchJournal(db: CollaborationDatabase): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS n8n_launches (
      owner_kind TEXT NOT NULL CHECK(owner_kind IN ('review', 'workflow')),
      workflow_run_id TEXT NOT NULL,
      intent_id TEXT NOT NULL,
      launch_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(owner_kind, workflow_run_id),
      UNIQUE(owner_kind, intent_id)
    );
  `)
  const legacy = z
    .object({ type: z.enum(['table', 'view']) })
    .parse(db.prepare("SELECT type FROM sqlite_master WHERE name = 'n8n_review_launches'").get())
  // Older kernel upgrades can be rerun after this independently completed migration.
  if (legacy.type === 'view') {
    return
  }
  db.exec(`
    INSERT INTO n8n_launches (owner_kind, workflow_run_id, intent_id, launch_json, created_at)
      SELECT 'review', workflow_run_id, intent_id, launch_json, created_at
      FROM n8n_review_launches;
    DROP TABLE n8n_review_launches;
    CREATE VIEW n8n_review_launches AS
      SELECT workflow_run_id, intent_id, launch_json, created_at
      FROM n8n_launches WHERE owner_kind = 'review';
  `)
}
