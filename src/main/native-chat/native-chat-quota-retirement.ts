import type Database from '../sqlite/sync-database'
import { z } from 'zod'

/**
 * Retires the quota hold (removed 2026-11-17): messages now always go out and the provider's own
 * limit error is the notice. Clears holds written by older builds and ends turns they parked as
 * "interrupted by quota" so the queue is not blocked waiting for a recovery that no longer exists.
 * Exit: drop once no install predates the removal.
 */
export function retireNativeChatQuotaHolds(db: Database.Database): void {
  const columns = z
    .array(z.object({ name: z.string() }))
    .parse(db.prepare('PRAGMA table_info(native_chat_queue_scopes)').all())
  if (columns.some((column) => column.name === 'quota_json')) {
    db.exec('UPDATE native_chat_queue_scopes SET quota_json = NULL WHERE quota_json IS NOT NULL')
  }
  db.exec(`UPDATE native_chat_queue_items
    SET status = 'failed',
      item_json = json_set(json_remove(item_json, '$.quotaIdentity'),
        '$.status', 'failed', '$.failureKind', 'execution')
    WHERE status = 'unknown' AND json_extract(item_json, '$.errorCode') = 'quota_exhausted'`)
}
