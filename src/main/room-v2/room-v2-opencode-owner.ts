import { join } from 'node:path'
import type { AgentProviderSessionMetadata } from '../../shared/agent-session-resume'
import { splitOpenCodeSqliteCandidate } from '../ai-vault/session-scanner-opencode-sqlite-paths'
import Database from '../sqlite/sync-database'
import { canonicalDirectory, containedFile } from './room-v2-native-owner-paths'

/** Verify the persisted conversation by primary key without opening an ACP process. */
export function resolveOpenCodeOwner(home: string, session: AgentProviderSessionMetadata) {
  const root = canonicalDirectory(home)
  const store = containedFile(root, join(root, 'opencode.db'))
  if (session.transcriptPath) {
    const locator = splitOpenCodeSqliteCandidate(session.transcriptPath)
    if (
      !locator ||
      locator.sessionId !== session.id ||
      containedFile(root, locator.dbPath) !== store
    ) {
      throw new Error('room_native_source_outside_owner')
    }
  }
  const db = new Database(store, { readonly: true, fileMustExist: true, timeout: 100 })
  try {
    if (!db.prepare('SELECT id FROM session WHERE id = ?').get(session.id)) {
      throw new Error('room_native_session_missing')
    }
  } finally {
    db.close()
  }
  return { root, profile: null, store }
}
