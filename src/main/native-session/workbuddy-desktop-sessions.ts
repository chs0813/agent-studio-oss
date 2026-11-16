import { z } from 'zod'
import { readSqliteDatabase } from '../sqlite/read-sqlite-database'

const sessionSchema = z.object({
  sessionId: z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0),
  cwd: z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0),
  displayName: z.string().nullable(),
  model: z.string().nullable(),
  effort: z.string().nullable(),
  permissionMode: z.string().nullable(),
  expertId: z.string().nullable(),
  expertRuntimeIdentity: z.string().nullable().optional(),
  expertMarketplace: z.string().nullable().optional(),
  createdAtMs: z.number().int().nonnegative(),
  updatedAtMs: z.number().int().nonnegative(),
  lastActivityAtMs: z.number().int().nonnegative().nullable(),
  deletedAtMs: z.number().int().nonnegative().nullable(),
  desktopStatus: z.string().nullable()
})

/** Original desktop metadata only; status is neither authentication nor a turn receipt. */
export type WorkBuddyDesktopSession = z.infer<typeof sessionSchema>

// Select only non-secret metadata; session_settings and other payloads never leave SQLite.
const sessionProjection = `SELECT id AS sessionId, cwd,
  COALESCE(NULLIF(custom_title, ''), title) AS displayName,
  model, thought_level AS effort, permission_mode AS permissionMode,
  expert_id AS expertId, expert_runtime_identity AS expertRuntimeIdentity,
  expert_marketplace AS expertMarketplace, created_at AS createdAtMs, updated_at AS updatedAtMs,
  last_activity_at AS lastActivityAtMs, deleted_at AS deletedAtMs,
  status AS desktopStatus FROM sessions`

function decodeSession(raw: unknown): WorkBuddyDesktopSession {
  const parsed = sessionSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error('workbuddy_desktop_metadata_invalid')
  }
  return parsed.data
}

export function listWorkBuddyDesktopSessions(
  dbPath: string,
  options: { limit: number; offset?: number }
): WorkBuddyDesktopSession[] {
  const { limit, offset = 0 } = options
  if (!Number.isSafeInteger(limit) || limit <= 0 || !Number.isSafeInteger(offset) || offset < 0) {
    throw new Error('workbuddy_desktop_query_invalid')
  }
  return readSqliteDatabase({
    dbPath,
    read: (db) =>
      db
        .prepare(`${sessionProjection} WHERE deleted_at IS NULL
          ORDER BY COALESCE(last_activity_at, updated_at, created_at) DESC, id ASC
          LIMIT ? OFFSET ?`)
        .all(limit, offset)
        .map(decodeSession)
  })
}

export function getWorkBuddyDesktopSession(
  dbPath: string,
  sessionId: string
): WorkBuddyDesktopSession | null {
  if (typeof sessionId !== 'string' || !sessionId.trim()) {
    throw new Error('workbuddy_desktop_query_invalid')
  }
  return readSqliteDatabase({
    dbPath,
    read: (db) => {
      const row = db.prepare(`${sessionProjection} WHERE id = ?`).get(sessionId)
      return row === undefined ? null : decodeSession(row)
    }
  })
}
