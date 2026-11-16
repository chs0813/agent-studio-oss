import type Database from '../sqlite/sync-database'
import { z } from 'zod'
import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'

const holdSchema = z
  .object({
    identity: z
      .object({ provider: z.string().min(1), credentialRef: z.string().regex(/^[a-f0-9]{64}$/) })
      .strict(),
    observedAt: z.iso.datetime({ offset: true }),
    resetAt: z.iso.datetime({ offset: true }).optional()
  })
  .strict()
export type NativeChatQuotaHold = z.infer<typeof holdSchema>

/** Quota evidence belongs to the existing durable scope record, independently of live state. */
export function migrateNativeChatQuota(db: Database.Database): void {
  const columns = z
    .array(z.object({ name: z.string() }))
    .parse(db.prepare('PRAGMA table_info(native_chat_queue_scopes)').all())
  if (!columns.some((column) => column.name === 'quota_json')) {
    db.exec('ALTER TABLE native_chat_queue_scopes ADD COLUMN quota_json TEXT')
  }
}

export function writeNativeChatQuota(
  db: Database.Database,
  scopeKey: string,
  hold: NativeChatQuotaHold
): void {
  const value = holdSchema.parse(hold)
  const result = db
    .prepare('UPDATE native_chat_queue_scopes SET quota_json = ? WHERE scope_key = ?')
    .run(JSON.stringify(value), scopeKey)
  if (result.changes !== 1) {
    throw new Error('native_chat_quota_scope_missing')
  }
}

export function readNativeChatQuotas(db: Database.Database): NativeChatQuotaHold[] {
  return db
    .prepare('SELECT quota_json FROM native_chat_queue_scopes WHERE quota_json IS NOT NULL')
    .all()
    .map((row) => {
      const { quota_json } = z.object({ quota_json: z.string() }).parse(row)
      return holdSchema.parse(JSON.parse(quota_json))
    })
}

/** Called only after a successful same-identity probe and the selected recovery policy permits it. */
export function clearNativeChatQuota(db: Database.Database, identity: NativeQuotaIdentity): void {
  const rows = z
    .array(z.object({ scope_key: z.string(), quota_json: z.string() }))
    .parse(
      db
        .prepare(
          'SELECT scope_key, quota_json FROM native_chat_queue_scopes WHERE quota_json IS NOT NULL'
        )
        .all()
    )
  for (const row of rows) {
    const hold = holdSchema.parse(JSON.parse(row.quota_json))
    if (
      hold.identity.provider === identity.provider &&
      hold.identity.credentialRef === identity.credentialRef
    ) {
      db.prepare(
        'UPDATE native_chat_queue_scopes SET quota_json = NULL WHERE scope_key = ? AND quota_json = ?'
      ).run(row.scope_key, row.quota_json)
    }
  }
}
