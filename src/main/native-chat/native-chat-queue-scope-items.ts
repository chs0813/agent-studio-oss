import { z } from 'zod'
import type SyncDatabase from '../sqlite/sync-database'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'

const itemRowSchema = z.object({ item_json: z.string() })
const scopeKeySchema = z.object({ scope_key: z.string() })

/**
 * Parsed rows for one scope. Status ticks update the changed item; they do not reparse its history.
 * The public list still returns every row, including settled ones.
 */
export class NativeChatQueueScopeItems {
  private readonly items = new Map<string, NativeChatQueueItem[]>()

  list(scopeKey: string, load: (scopeKey: string) => NativeChatQueueItem[]): NativeChatQueueItem[] {
    const cached = this.items.get(scopeKey)
    if (cached) {
      return cached.slice()
    }
    const loaded = load(scopeKey)
    this.items.set(scopeKey, loaded)
    return loaded.slice()
  }

  insert(scopeKey: string, item: NativeChatQueueItem): void {
    this.items.get(scopeKey)?.push(item)
  }

  replace(scopeKey: string, item: NativeChatQueueItem): void {
    const items = this.items.get(scopeKey)
    if (!items) {
      return
    }
    const index = items.findIndex((entry) => entry.id === item.id)
    if (index !== -1) {
      items[index] = item
      return
    }
    this.items.delete(scopeKey)
  }

  drop(scopeKey: string): void {
    this.items.delete(scopeKey)
  }

  clear(): void {
    this.items.clear()
  }
}

const openStatuses = ['queued', 'dispatching', 'submitted', 'working', 'unknown', 'failed']

/** Unfinished attempts only. Skips the activity-window sort over settled history. */
export function selectOpenQueueItems(
  db: SyncDatabase,
  parse: (itemJson: string) => NativeChatQueueItem
): NativeChatQueueItem[] {
  const placeholders = openStatuses.map(() => '?').join(', ')
  return db
    .prepare(
      `SELECT item_json FROM native_chat_queue_items AS item
       WHERE item.status IN (${placeholders})
         AND NOT EXISTS (
           SELECT 1 FROM native_chat_queue_items AS retry
           WHERE retry.scope_key = item.scope_key
             AND json_extract(retry.item_json, '$.retryOfItemId') = item.item_id
         )
       ORDER BY item.scope_key, item.sequence`
    )
    .all(...openStatuses)
    .map((row) => parse(itemRowSchema.parse(row).item_json))
}

export function selectQuotaRecoveryScopeKeys(db: SyncDatabase): string[] {
  return db
    .prepare(
      `SELECT DISTINCT scope_key FROM native_chat_queue_items
       WHERE status = 'queued' OR (status = 'failed'
         AND json_extract(item_json, '$.errorCode') = 'quota_exhausted'
         AND json_extract(item_json, '$.failureKind') = 'not_sent')
         OR (status = 'unknown' AND json_extract(item_json, '$.errorCode') = 'quota_exhausted'
           AND json_extract(item_json, '$.quotaIdentity') IS NOT NULL
           AND json_extract(item_json, '$.turnId') IS NOT NULL)
       ORDER BY scope_key`
    )
    .all()
    .map((row) => scopeKeySchema.parse(row).scope_key)
}

export function selectScopeQueueItems(
  db: SyncDatabase,
  scopeKey: string,
  parse: (itemJson: string) => NativeChatQueueItem
): NativeChatQueueItem[] {
  return db
    .prepare(
      `SELECT item_json FROM native_chat_queue_items
       WHERE scope_key = ? ORDER BY sequence ASC`
    )
    .all(scopeKey)
    .map((row) => parse(itemRowSchema.parse(row).item_json))
}
