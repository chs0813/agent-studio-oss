import { closeSync, openSync, readSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { normalizeHermesProfileName } from '../../shared/hermes-profile-identity'
import type { AgentProviderSessionMetadata } from '../../shared/agent-session-resume'
import { hermesReceiptDatabasePath } from '../native-session/hermes-durable-receipt'
import Database from '../sqlite/sync-database'
import { canonicalDirectory, containedFile } from './room-v2-native-owner-paths'

export { canonicalDirectory, containedFile } from './room-v2-native-owner-paths'

/** Read metadata only; no provider startup, transcript import, or credential access. */
export function resolveHermesOwner(home: string, session: AgentProviderSessionMetadata) {
  const root = canonicalDirectory(home)
  let profile: string | null = null
  if (session.transcriptPath) {
    // Hermes also represents DB-only sessions by a sessions/<id>.json path.
    // Resolve the parent (not arbitrary ancestors) even if that export does not exist.
    const parent = canonicalDirectory(dirname(session.transcriptPath))
    const parts = relative(root, parent).split(sep)
    if (parts.length === 3 && parts[0] === 'profiles' && parts[2] === 'sessions') {
      profile = normalizeHermesProfileName(parts[1])?.toLowerCase() ?? null
      if (!profile || profile !== parts[1]) {
        throw new Error('room_native_profile_invalid')
      }
    } else if (parts.length !== 1 || parts[0] !== 'sessions') {
      throw new Error('room_native_source_outside_owner')
    }
  }
  const dbPath = containedFile(root, hermesReceiptDatabasePath(root, profile))
  const db = new Database(dbPath, { readonly: true, fileMustExist: true, timeout: 100 })
  try {
    const rows = db.prepare('SELECT id FROM sessions WHERE id=? LIMIT 2').all(session.id)
    if (rows.length !== 1) {
      throw new Error('room_native_session_missing')
    }
  } finally {
    db.close()
  }
  return { root, profile, store: dbPath }
}

/** Codex's session_meta line embeds instructions and tool schemas; it can exceed 100 KiB. */
const CODEX_HEADER_MAX_BYTES = 1_048_576

function verifyCodexHeader(path: string, sessionId: string): void {
  const fd = openSync(path, 'r')
  try {
    const buffer = Buffer.alloc(CODEX_HEADER_MAX_BYTES)
    let length = 0
    let newline = -1
    while (newline === -1 && length < buffer.length) {
      const read = readSync(fd, buffer, length, Math.min(65_536, buffer.length - length), length)
      if (read === 0) {
        break
      }
      const found = buffer.subarray(length, length + read).indexOf(10)
      newline = found === -1 ? -1 : length + found
      length += read
    }
    if (newline === -1) {
      throw new Error('room_native_header_unavailable')
    }
    let row
    try {
      row = JSON.parse(buffer.subarray(0, newline).toString('utf8'))
    } catch {
      throw new Error('room_native_header_invalid')
    }
    if (row?.type !== 'session_meta' || row.payload?.id !== sessionId) {
      throw new Error('room_native_session_mismatch')
    }
  } finally {
    closeSync(fd)
  }
}

/**
 * Owner proof for a Studio-created Codex thread that has not run a turn yet.
 * Why: Codex writes neither the threads row nor the rollout until the first turn, so
 * the per-session proof below cannot exist yet. The durable `pending_first_turn`
 * lifecycle is Studio's own record that it created this thread in this home, and
 * the Room only needs the home: its conversation is a new thread, never this one.
 */
export function resolvePendingCodexOwner(home: string) {
  const root = canonicalDirectory(home)
  const dbPath = containedFile(root, join(root, 'state_5.sqlite'))
  return { root, profile: null, store: dbPath }
}

export function resolveCodexOwner(home: string, session: AgentProviderSessionMetadata) {
  const root = canonicalDirectory(home)
  // Installed native schema, not a public API. Unknown schema fails closed;
  // never scan all history roots or pick the latest database/thread by time.
  const dbPath = containedFile(root, join(root, 'state_5.sqlite'))
  const db = new Database(dbPath, { readonly: true, fileMustExist: true, timeout: 100 })
  let transcript: string
  try {
    const rows = db.prepare('SELECT rollout_path FROM threads WHERE id=? LIMIT 2').all(session.id)
    if (rows.length !== 1 || typeof rows[0].rollout_path !== 'string') {
      throw new Error('room_native_session_missing')
    }
    transcript = containedFile(root, rows[0].rollout_path)
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('room_native_')) {
      throw error
    }
    throw new Error('room_native_codex_store_incompatible')
  } finally {
    db.close()
  }
  const directory = relative(root, transcript).split(sep)[0]
  if (directory !== 'sessions' && directory !== 'archived_sessions') {
    throw new Error('room_native_source_outside_owner')
  }
  if (session.transcriptPath && containedFile(root, session.transcriptPath) !== transcript) {
    throw new Error('room_native_source_mismatch')
  }
  verifyCodexHeader(transcript, session.id)
  return { root, profile: null, store: dbPath }
}

export {
  resolveClaudeOwner,
  resolveGrokOwner,
  resolveOpenClawOwner
} from './room-v2-native-provider-owners'
