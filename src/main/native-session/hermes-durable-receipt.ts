import { basename, dirname, isAbsolute, join } from 'node:path'
import { normalizeHermesProfileName } from '../../shared/hermes-profile-identity'
import Database from '../sqlite/sync-database'

export type HermesDurableReceipt = {
  userRowId: number
  assistantRowId: number
  text: string
  terminalFailure?: true
}
export type HermesReceiptAddress = { userRowId?: number; assistantRowId: number }

export function hermesReceiptDatabasePath(home: string, profile: string | null): string {
  if (!isAbsolute(home)) {
    throw new Error('hermes_receipt_home_invalid')
  }
  if (!profile) {
    return join(home, 'state.db')
  }
  const normalized = normalizeHermesProfileName(profile)?.toLowerCase()
  if (!normalized) {
    throw new Error('hermes_receipt_profile_invalid')
  }
  const root = basename(dirname(home)) === 'profiles' ? dirname(dirname(home)) : home
  if (normalized === 'default') {
    return join(root, 'state.db')
  }
  return join(root, 'profiles', normalized, 'state.db')
}

/** SQLite-backed native profile locator; no transcript file is created or copied. */
export function hermesSessionTranscriptLocator(
  home: string,
  profile: string | null,
  sessionId: string
) {
  return join(dirname(hermesReceiptDatabasePath(home, profile)), 'sessions', `${sessionId}.json`)
}

/** Read only the exact marked user row and the terminal tail, never copy an entire transcript. */
export function readHermesDurableReceipt(
  databasePath: string,
  sessionId: string,
  prompt: string,
  scope?: 'historical',
  address?: HermesReceiptAddress
): HermesDurableReceipt | null {
  const db = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 100 })
  try {
    db.exec('BEGIN')
    // Compile required columns even before the nonce exists, so incompatible stores fail before send.
    db.prepare('SELECT id, role, finish_reason, tool_calls, active FROM messages LIMIT 0').all()
    const users = db
      .prepare(`SELECT id FROM messages
      WHERE session_id=? AND role='user' AND content=? AND active=1 LIMIT 2`)
      .all(sessionId, prompt)
    if (users.length > 1) {
      throw new Error('hermes_receipt_ambiguous_prompt')
    }
    if (!users.length) {
      return null
    }
    const userRowId = Number(users[0].id)
    if (
      address &&
      (!Number.isSafeInteger(address.assistantRowId) ||
        address.assistantRowId <= userRowId ||
        (address.userRowId !== undefined && address.userRowId !== userRowId))
    ) {
      return null
    }
    const displayKind = db
      .prepare('PRAGMA table_info(messages)')
      .all()
      .some((column) => column.name === 'display_kind')
      ? 'display_kind'
      : 'NULL'
    const nextUser = db
      .prepare(`SELECT id FROM messages
      WHERE session_id=? AND role='user' AND active=1 AND id>? ORDER BY id ASC LIMIT 1`)
      .get(sessionId, userRowId)
    if (!address && nextUser && scope !== 'historical') {
      return null
    }
    const final = db
      .prepare(`SELECT id, role, finish_reason, tool_calls, ${displayKind} AS display_kind, length(content) AS size,
      CASE WHEN length(content)<=12000 THEN content ELSE NULL END AS content
      FROM messages WHERE session_id=? AND active=1 AND id>?
      AND (? IS NULL OR id<?) ${address ? 'AND id=?' : ''}
      ORDER BY id DESC LIMIT 1`)
      .get(
        ...(address
          ? [sessionId, userRowId, null, null, address.assistantRowId]
          : [sessionId, userRowId, nextUser?.id ?? null, nextUser?.id ?? null])
      )
    if (
      !final ||
      Number(final.id) <= userRowId ||
      final.role !== 'assistant' ||
      final.tool_calls != null
    ) {
      return null
    }
    if (final.display_kind === 'failed_turn') {
      return { userRowId, assistantRowId: Number(final.id), text: '', terminalFailure: true }
    }
    if (!address && final.finish_reason !== 'stop') {
      return null
    }
    if (Number(final.size) > 12000) {
      throw new Error('hermes_receipt_reply_limit')
    }
    if (typeof final.content !== 'string' || !final.content.trim()) {
      return null
    }
    return { userRowId, assistantRowId: Number(final.id), text: final.content }
  } finally {
    db.close()
  }
}
