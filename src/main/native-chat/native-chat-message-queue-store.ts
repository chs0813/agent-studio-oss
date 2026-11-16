import {
  migrateNativeChatQuota,
  writeNativeChatQuota,
  readNativeChatQuotas,
  clearNativeChatQuota,
  type NativeChatQuotaHold
} from './native-chat-quota-store'
import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'
import {
  nativeChatQueueFailureKind,
  nativeChatQueueScopeKey
} from '../../shared/native-chat-message-queue'
import { z } from 'zod'
import Database from '../sqlite/sync-database'
import {
  NATIVE_CHAT_QUEUE_SCHEMA,
  recoveredQueueItem,
  parseQueueItemUpdate,
  bindingSchema,
  itemSchema
} from './native-chat-message-queue-schema'
import {
  NativeChatQueueScopeItems,
  selectOpenQueueItems,
  selectQuotaRecoveryScopeKeys,
  selectScopeQueueItems
} from './native-chat-queue-scope-items'
import type {
  NativeChatQueueItem,
  NativeChatQueueScope,
  NativeChatQueueStatus
} from '../../shared/native-chat-message-queue'

export { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'

const itemRowSchema = z.object({ item_json: z.string() })
const countRowSchema = z.object({ count: z.number().int().nonnegative() })
const scopeRowSchema = z.object({
  scope_json: z.string(),
  external_state: z.enum(['idle', 'working', 'unknown']),
  external_turn_id: z.string().nullable(),
  updated_at: z.string()
})

export type NativeChatQueueExternalState = 'idle' | 'working' | 'unknown'

export type NativeChatQueueScopeState = {
  scope: NativeChatQueueScope
  state: NativeChatQueueExternalState
  turnId?: string
  updatedAt: string
}

const startedStatuses: readonly NativeChatQueueStatus[] = ['dispatching', 'submitted', 'working']

export class NativeChatMessageQueueStore {
  private readonly db: Database.Database
  private readonly scopeItems = new NativeChatQueueScopeItems()

  constructor(path: string) {
    this.db = new Database(path)
    this.db.pragma('busy_timeout = 5000')
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('synchronous = NORMAL')
    this.migrate()
  }

  close(): void {
    this.scopeItems.clear()
    this.db.close()
  }

  recoverInterruptedRuntime(now: string): void {
    for (const item of this.listByStatuses(['queued'])) {
      if (
        item.notificationOnly ||
        (item.origin?.kind === 'agent_direct' && item.origin.direction !== 'request')
      ) {
        this.put({ ...item, status: 'completed', updatedAt: now })
      }
    }
    for (const item of this.listByStatuses(startedStatuses)) {
      this.put(recoveredQueueItem(item, now))
      this.putScopeState(item, 'unknown', now, item.turnId)
    }
    for (const scope of this.listScopeStates()) {
      if (scope.state === 'working') {
        this.putScopeState(scope.scope, 'unknown', now, scope.turnId)
      }
    }
  }

  get(itemId: string): NativeChatQueueItem | null {
    const row = this.db
      .prepare('SELECT item_json FROM native_chat_queue_items WHERE item_id = ?')
      .get(itemId)
    return row ? this.parseItem(itemRowSchema.parse(row).item_json) : null
  }

  findByIdempotency(scopeKey: string, idempotencyKey: string): NativeChatQueueItem | null {
    const row = this.db
      .prepare(
        `SELECT item_json FROM native_chat_queue_items
         WHERE scope_key = ? AND idempotency_key = ?`
      )
      .get(scopeKey, idempotencyKey)
    return row ? this.parseItem(itemRowSchema.parse(row).item_json) : null
  }

  findAcrossScopesByIdempotency(idempotencyKey: string): NativeChatQueueItem[] {
    return this.db
      .prepare(
        `SELECT item_json FROM native_chat_queue_items
         WHERE idempotency_key = ? LIMIT 2`
      )
      .all(idempotencyKey)
      .map((row) => this.parseItem(itemRowSchema.parse(row).item_json))
  }

  list(scopeKey: string): NativeChatQueueItem[] {
    return this.scopeItems.list(scopeKey, (key) =>
      selectScopeQueueItems(this.db, key, (value) => this.parseItem(value))
    )
  }

  /** Unfinished attempts. Archive checks use this instead of the activity window. */
  listOpenItems(): NativeChatQueueItem[] {
    return selectOpenQueueItems(this.db, (value) => this.parseItem(value))
  }

  listQueuedScopeKeys(): string[] {
    return this.db
      .prepare(
        `SELECT DISTINCT scope_key FROM native_chat_queue_items
         WHERE status = 'queued' ORDER BY scope_key`
      )
      .all()
      .map((row) => z.object({ scope_key: z.string() }).parse(row).scope_key)
  }

  listQuotaRecoveryScopeKeys(): string[] {
    return selectQuotaRecoveryScopeKeys(this.db)
  }

  countOpen(scopeKey?: string): number {
    const row = this.db
      .prepare(`
      SELECT COUNT(*) AS count FROM native_chat_queue_items AS item
      WHERE item.status NOT IN ('completed', 'interrupted', 'cancelled')
      AND (item.status NOT IN ('failed', 'unknown') OR item.item_id NOT IN (
        SELECT json_extract(item_json, '$.retryOfItemId') FROM native_chat_queue_items
        WHERE json_extract(item_json, '$.retryOfItemId') IS NOT NULL
      )) ${scopeKey ? 'AND item.scope_key = ?' : ''}
    `)
      .get(...(scopeKey ? [scopeKey] : []))
    return countRowSchema.parse(row).count
  }

  insert(scopeKey: string, item: NativeChatQueueItem): void {
    const stored = itemSchema.parse(item)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const row = this.db
        .prepare(
          `SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence
           FROM native_chat_queue_items WHERE scope_key = ?`
        )
        .get(scopeKey)
      const sequence = z.object({ sequence: z.number().int().positive() }).parse(row).sequence
      this.db
        .prepare(
          `INSERT INTO native_chat_queue_items(
             item_id, scope_key, idempotency_key, sequence, status, item_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          stored.id,
          scopeKey,
          stored.idempotencyKey,
          sequence,
          stored.status,
          JSON.stringify(stored),
          stored.createdAt,
          stored.updatedAt
        )
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    this.scopeItems.insert(scopeKey, this.parseItem(JSON.stringify(stored)))
  }

  /** Moves one item ahead of every other item in its scope, so it is the next one sent. */
  promote(scopeKey: string, itemId: string): void {
    this.db
      .prepare(
        `UPDATE native_chat_queue_items
         SET sequence = (SELECT MIN(sequence) - 1 FROM native_chat_queue_items WHERE scope_key = ?)
         WHERE scope_key = ? AND item_id = ?`
      )
      .run(scopeKey, scopeKey, itemId)
    this.scopeItems.drop(scopeKey)
  }

  put(item: NativeChatQueueItem): void {
    const parsed = parseQueueItemUpdate(item, item.status === 'unknown' ? this.get(item.id) : null)
    this.db
      .prepare(
        `UPDATE native_chat_queue_items
         SET status = ?, item_json = ?, updated_at = ? WHERE item_id = ?`
      )
      .run(parsed.status, JSON.stringify(parsed), parsed.updatedAt, parsed.id)
    this.scopeItems.replace(nativeChatQueueScopeKey(parsed), this.parseItem(JSON.stringify(parsed)))
  }

  getScopeState(scopeKey: string): NativeChatQueueScopeState | null {
    const row = this.db
      .prepare(
        `SELECT scope_json, external_state, external_turn_id, updated_at
         FROM native_chat_queue_scopes WHERE scope_key = ?`
      )
      .get(scopeKey)
    if (!row) {
      return null
    }
    const parsed = scopeRowSchema.parse(row)
    return {
      scope: z
        .object({ hostKey: z.literal('local'), binding: bindingSchema })
        .parse(JSON.parse(parsed.scope_json)),
      state: parsed.external_state,
      updatedAt: parsed.updated_at,
      ...(parsed.external_turn_id ? { turnId: parsed.external_turn_id } : {})
    }
  }

  putScopeState(
    scope: NativeChatQueueScope,
    state: NativeChatQueueExternalState,
    now: string,
    turnId?: string
  ): void {
    const scopeKey = nativeChatQueueScopeKey(scope)
    this.db
      .prepare(
        `INSERT INTO native_chat_queue_scopes(
           scope_key, scope_json, external_state, external_turn_id, updated_at
         ) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(scope_key) DO UPDATE SET
           scope_json = excluded.scope_json,
           external_state = excluded.external_state,
           external_turn_id = excluded.external_turn_id,
           updated_at = excluded.updated_at`
      )
      .run(
        scopeKey,
        JSON.stringify({ hostKey: scope.hostKey, binding: scope.binding }),
        state,
        turnId ?? null,
        now
      )
  }

  /** Items a provider may be running right now, in every scope. */
  listStarted(): NativeChatQueueItem[] {
    return this.listByStatuses(startedStatuses)
  }

  private listByStatuses(statuses: readonly NativeChatQueueStatus[]): NativeChatQueueItem[] {
    const placeholders = statuses.map(() => '?').join(', ')
    return this.db
      .prepare(`SELECT item_json FROM native_chat_queue_items WHERE status IN (${placeholders})`)
      .all(...statuses)
      .map((row) => this.parseItem(itemRowSchema.parse(row).item_json))
  }

  listScopeStates(): NativeChatQueueScopeState[] {
    return this.db
      .prepare(
        `SELECT scope_json, external_state, external_turn_id, updated_at FROM native_chat_queue_scopes`
      )
      .all()
      .map((row) => {
        const parsed = scopeRowSchema.parse(row)
        return {
          scope: z
            .object({ hostKey: z.literal('local'), binding: bindingSchema })
            .parse(JSON.parse(parsed.scope_json)),
          state: parsed.external_state,
          updatedAt: parsed.updated_at,
          ...(parsed.external_turn_id ? { turnId: parsed.external_turn_id } : {})
        }
      })
  }

  /** Current unfinished attempts plus the latest receipt, without loading conversation history. */
  listActivityItems(): NativeChatQueueItem[] {
    return this.db
      .prepare(`WITH ranked AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY scope_key ORDER BY sequence DESC) AS rank
        FROM native_chat_queue_items
      ) SELECT item_json FROM ranked AS item
      WHERE (rank = 1 OR status IN ('queued', 'dispatching', 'submitted', 'working', 'unknown', 'failed'))
        AND NOT EXISTS (SELECT 1 FROM native_chat_queue_items AS retry
          WHERE retry.scope_key = item.scope_key
            AND json_extract(retry.item_json, '$.retryOfItemId') = item.item_id)
      ORDER BY scope_key, sequence`)
      .all()
      .map((row) => this.parseItem(itemRowSchema.parse(row).item_json))
  }

  private parseItem(value: string): NativeChatQueueItem {
    const item = itemSchema.parse(JSON.parse(value))
    const failureKind = nativeChatQueueFailureKind(item)
    return failureKind ? { ...item, failureKind } : item
  }

  private migrate(): void {
    this.db.exec(NATIVE_CHAT_QUEUE_SCHEMA)
    migrateNativeChatQuota(this.db)
  }

  putQuotaHold(scopeKey: string, hold: NativeChatQuotaHold): void {
    writeNativeChatQuota(this.db, scopeKey, hold)
  }

  listQuotaHolds(): NativeChatQuotaHold[] {
    return readNativeChatQuotas(this.db)
  }

  clearQuotaHold(identity: NativeQuotaIdentity): void {
    clearNativeChatQuota(this.db, identity)
  }
}
