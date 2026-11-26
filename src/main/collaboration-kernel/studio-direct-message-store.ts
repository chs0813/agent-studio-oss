import { z } from 'zod'
import { STUDIO_DM_REPLY_TIMEOUT } from '../../shared/studio-direct-message'
import type { StudioDirectMessage } from '../../shared/studio-direct-message'
import { bindingSchema } from '../native-chat/native-chat-message-queue-schema'
import type { CollaborationDatabase } from './collaboration-kernel-database'

const schema = z
  .object({
    dmId: z.string(),
    fromAgentId: z.string(),
    toAgentId: z.string(),
    fromName: z.string(),
    toName: z.string(),
    fromBinding: bindingSchema.nullable(),
    toBinding: bindingSchema.nullable(),
    callerBinding: bindingSchema,
    callerTurnId: z.string(),
    roomId: z.string().nullable(),
    text: z.string(),
    // Compatibility: rows written while quota stops were held read as plain failures. Exit when
    // no stored direct message carries 'held_quota' (removed 2026-11-17).
    status: z.preprocess(
      (value) => (value === 'held_quota' ? 'failed' : value),
      z.enum(['queued', 'delivered', 'replied', 'no_reply', 'failed', 'unknown'])
    ),
    retry: z
      .object({ count: z.number().int().min(0).max(3), dueAt: z.string().nullable() })
      .strict()
      .optional(),
    requestItemId: z.string().nullable(),
    replyItemId: z.string().nullable(),
    noticeItemId: z.string().nullable(),
    responseText: z.string().nullable(),
    approval: z.object({ roomId: z.string(), attentionId: z.string() }).nullable(),
    errorCode: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string()
  })
  .strict()
const rowSchema = z.object({ message_json: z.string() })
const parse = (row: unknown): StudioDirectMessage =>
  schema.parse(JSON.parse(rowSchema.parse(row).message_json))

export function migrateStudioDirectMessages(db: CollaborationDatabase): void {
  db.exec(`CREATE TABLE IF NOT EXISTS studio_direct_messages (
    dm_id TEXT PRIMARY KEY, pair_key TEXT NOT NULL, status TEXT NOT NULL,
    message_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_studio_dm_pair ON studio_direct_messages(pair_key, created_at);
  CREATE INDEX IF NOT EXISTS idx_studio_dm_status ON studio_direct_messages(status, updated_at);`)
}

/** Delivery receipts only; the existing native queue owns every execution attempt. */
export class StudioDirectMessageStore {
  private readonly listeners = new Set<(message: StudioDirectMessage) => void>()
  constructor(private readonly db: CollaborationDatabase) {}

  get(dmId: string): StudioDirectMessage | null {
    const row = this.db
      .prepare('SELECT message_json FROM studio_direct_messages WHERE dm_id = ?')
      .get(dmId)
    return row ? parse(row) : null
  }

  put(message: StudioDirectMessage): StudioDirectMessage {
    const value = schema.parse(message)
    this.db
      .prepare(`INSERT INTO studio_direct_messages
      (dm_id, pair_key, status, message_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(dm_id) DO UPDATE SET status = excluded.status,
        message_json = excluded.message_json, updated_at = excluded.updated_at`)
      .run(
        value.dmId,
        JSON.stringify([value.fromAgentId, value.toAgentId].sort()),
        value.status,
        JSON.stringify(value),
        value.createdAt,
        value.updatedAt
      )
    for (const listener of this.listeners) {
      try {
        listener(value)
      } catch {
        /* A projection cannot undo a committed receipt. */
      }
    }
    return value
  }

  listActive(): StudioDirectMessage[] {
    return this.db
      .prepare(`SELECT message_json FROM studio_direct_messages
      WHERE status NOT IN ('replied', 'no_reply') OR
        (status = 'no_reply' AND json_extract(message_json, '$.errorCode') = ?
          AND json_extract(message_json, '$.noticeItemId') IS NULL)
      ORDER BY created_at, dm_id`)
      .all(STUDIO_DM_REPLY_TIMEOUT)
      .map(parse)
  }

  countPairSince(from: string, to: string, since: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS count FROM studio_direct_messages
      WHERE pair_key = ? AND created_at >= ?`)
      .get(JSON.stringify([from, to].sort()), since)
    return z.object({ count: z.number() }).parse(row).count
  }

  subscribe(listener: (message: StudioDirectMessage) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  hasRepliedPair(from: string, to: string): boolean {
    return !!this.db
      .prepare(`SELECT 1 FROM studio_direct_messages
      WHERE pair_key = ? AND status = 'replied' LIMIT 1`)
      .get(JSON.stringify([from, to].sort()))
  }
}
